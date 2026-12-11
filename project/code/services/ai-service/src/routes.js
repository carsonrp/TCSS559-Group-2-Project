import { performance } from 'node:perf_hooks';
import express, { Router } from 'express';
import { chainDuration, chainRequests } from './aiMetrics.js';
import { runActionItemChain } from './chains/actionItems.js';
import { runMeetingPrepChain } from './chains/meetingPrep.js';
import { runMeetingDraftChain } from './chains/meetingDraft.js';
import { extensionFor, MAX_AUDIO_BYTES, SttUnavailableError } from './stt/client.js';
import { LlmUnavailableError } from './llm/client.js';
import { createTrace, traceLlm, traceMonolith } from './trace.js';

const MAX_NOTES = 20000;
const MAX_QUESTION = 1000;
const DEFAULT_QUESTION = 'Prepare me for this meeting.';
const MAX_DRAFT_TEXT = 10000;

function validationError(res, message, field) {
  return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message, details: { field } } });
}

function requireToken(req, res, next) {
  const token = req.get('authorization') ?? '';
  if (!/^Bearer\s+\S+/i.test(token)) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required' } });
  }
  req.token = token;
  return next();
}

function requireMeetingId(req, res, next) {
  const meetingId = req.body?.meeting_id;
  if (!Number.isInteger(meetingId) || meetingId < 1) {
    return validationError(res, 'meeting_id must be a positive integer', 'meeting_id');
  }
  return next();
}

// Runs one chain with step tracing and usage metrics. The response carries
// the request id and every step, so the UI and the logs show the same trace.
async function runChain(chain, deps, run) {
  const trace = createTrace(chain);
  const started = performance.now();
  let result = 'ok';
  try {
    const data = await run({ llm: traceLlm(deps.llm, trace), monolith: traceMonolith(deps.monolith, trace), trace });
    return { ...data, request_id: trace.requestId, steps: trace.steps };
  } catch (error) {
    result = error instanceof LlmUnavailableError ? 'llm_unavailable' : error instanceof SttUnavailableError ? 'stt_unavailable' : 'error';
    throw error;
  } finally {
    const seconds = (performance.now() - started) / 1000;
    const mode = chain === 'transcribe' ? deps.stt.mode : deps.llm.mode;
    chainRequests.inc({ chain, mode, result });
    chainDuration.observe({ chain }, seconds);
    trace.log({ level: 'info', event: 'ai.chain.done', chain, request_id: trace.requestId, mode, result, latency_ms: Math.round(seconds * 1000) });
  }
}

export function createRouter(deps) {
  const router = Router();

  router.post('/chains/action-items', requireToken, requireMeetingId, async (req, res, next) => {
    const { meeting_id: meetingId, notes, save } = req.body;
    if (typeof notes !== 'string' || !notes.trim() || notes.length > MAX_NOTES) {
      return validationError(res, `notes must contain 1 to ${MAX_NOTES} characters`, 'notes');
    }
    if (save !== undefined && typeof save !== 'boolean') {
      return validationError(res, 'save must be a boolean', 'save');
    }
    try {
      const result = await runChain('action_items', deps, (traced) =>
        runActionItemChain({ meetingId, notes, save, token: req.token }, traced)
      );
      return res.status(save === false ? 200 : 201).json({ data: result });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/chains/meeting-prep', requireToken, requireMeetingId, async (req, res, next) => {
    const { meeting_id: meetingId, question } = req.body;
    if (question !== undefined && (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION)) {
      return validationError(res, `question must contain 1 to ${MAX_QUESTION} characters`, 'question');
    }
    try {
      const result = await runChain('meeting_prep', deps, (traced) =>
        runMeetingPrepChain({ meetingId, question: question?.trim() ?? DEFAULT_QUESTION, token: req.token }, traced)
      );
      return res.status(200).json({ data: result });
    } catch (error) {
      return next(error);
    }
  });

  // Audio to text. The body is the raw audio file (Content-Type audio/webm,
  // audio/mp4, audio/mpeg, audio/wav, ...), at most 25 MB.
  router.post(
    '/transcribe',
    requireToken,
    express.raw({ type: () => true, limit: MAX_AUDIO_BYTES }),
    async (req, res, next) => {
      const contentType = req.get('content-type');
      if (!extensionFor(contentType)) {
        return res.status(415).json({
          error: { code: 'UNSUPPORTED_AUDIO', message: 'Send audio as webm, ogg, mp4/m4a, mp3, wav or flac', details: { content_type: contentType ?? null } },
        });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return validationError(res, 'The request body must contain the audio file', 'body');
      }
      const language = typeof req.query.language === 'string' ? req.query.language.trim().toLowerCase() : undefined;
      if (language !== undefined && !/^[a-z]{2}$/.test(language)) {
        return validationError(res, 'language must be a two-letter code such as en', 'language');
      }
      try {
        const result = await runChain('transcribe', deps, async ({ monolith, trace }) => {
          await monolith.verifyToken(req.token);
          const transcript = await trace.step(deps.stt.mode === 'mock' ? 'stt.mock' : 'stt.transcribe', (record) => {
            record.audio_bytes = req.body.length;
            return deps.stt.transcribe({ audio: req.body, contentType, language });
          });
          return { mode: deps.stt.mode, ...transcript };
        });
        return res.status(200).json({ data: result });
      } catch (error) {
        return next(error);
      }
    }
  );

  // Text to a meeting draft. Never creates the meeting.
  router.post('/chains/meeting-draft', requireToken, async (req, res, next) => {
    const { text, time_zone: timeZone } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_DRAFT_TEXT) {
      return validationError(res, `text must contain 1 to ${MAX_DRAFT_TEXT} characters`, 'text');
    }
    if (timeZone !== undefined && (typeof timeZone !== 'string' || timeZone.length > 64)) {
      return validationError(res, 'time_zone must be an IANA time zone name', 'time_zone');
    }
    try {
      const result = await runChain('meeting_draft', deps, (traced) =>
        runMeetingDraftChain({ text: text.trim(), timeZone, token: req.token }, traced)
      );
      return res.status(200).json({ data: result });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
