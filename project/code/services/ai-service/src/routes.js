import { Router } from 'express';
import { runActionItemChain } from './chains/actionItems.js';

const MAX_NOTES = 20000;

function validationError(res, message, field) {
  return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message, details: { field } } });
}

export function createRouter(deps) {
  const router = Router();

  router.post('/chains/action-items', async (req, res, next) => {
    const token = req.get('authorization') ?? '';
    if (!/^Bearer\s+\S+/i.test(token)) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required' } });
    }
    const { meeting_id: meetingId, notes, save } = req.body ?? {};
    if (!Number.isInteger(meetingId) || meetingId < 1) {
      return validationError(res, 'meeting_id must be a positive integer', 'meeting_id');
    }
    if (typeof notes !== 'string' || !notes.trim() || notes.length > MAX_NOTES) {
      return validationError(res, `notes must contain 1 to ${MAX_NOTES} characters`, 'notes');
    }
    if (save !== undefined && typeof save !== 'boolean') {
      return validationError(res, 'save must be a boolean', 'save');
    }
    try {
      const result = await runActionItemChain({ meetingId, notes, save, token }, deps);
      return res.status(save === false ? 200 : 201).json({ data: result });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
