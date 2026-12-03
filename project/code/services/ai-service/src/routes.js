import { Router } from 'express';
import { runActionItemChain } from './chains/actionItems.js';
import { runMeetingPrepChain } from './chains/meetingPrep.js';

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
      const result = await runActionItemChain({ meetingId, notes, save, token: req.token }, deps);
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
      const result = await runMeetingPrepChain(
        { meetingId, question: question?.trim() ?? DEFAULT_QUESTION, token: req.token },
        deps
      );
      return res.status(200).json({ data: result });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
