import { performance } from 'node:perf_hooks';
import { Router } from 'express';
import { chainDuration, chainRequests } from './aiMetrics.js';
import { runActionItemChain } from './chains/actionItems.js';
import { runMeetingPrepChain } from './chains/meetingPrep.js';
import { LlmUnavailableError } from './llm/client.js';
import { createTrace, traceLlm, traceMonolith } from './trace.js';

const MAX_NOTES = 20000;
const MAX_QUESTION = 1000;
const DEFAULT_QUESTION = 'Prepare me for this meeting.';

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
    result = error instanceof LlmUnavailableError ? 'llm_unavailable' : 'error';
    throw error;
  } finally {
    const seconds = (performance.now() - started) / 1000;
    chainRequests.inc({ chain, mode: deps.llm.mode, result });
    chainDuration.observe({ chain }, seconds);
    trace.log({ level: 'info', event: 'ai.chain.done', chain, request_id: trace.requestId, mode: deps.llm.mode, result, latency_ms: Math.round(seconds * 1000) });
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

  return router;
}
