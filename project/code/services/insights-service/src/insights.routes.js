import { Router } from 'express';
import { param, query, validationResult } from 'express-validator';
import { ServiceError } from './errors.js';
import { getInsightsSummaryController, getMeetingInsightsController } from './insights.controller.js';
import { streamSummaryController } from './insights.stream.js';

function handleValidationErrors(req, _res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) return next();

  const details = result.array().map((error) => ({
    field: error.path,
    message: error.msg,
    location: error.location,
    value: error.value,
  }));
  return next(new ServiceError('Validation failed', 422, 'VALIDATION_ERROR', details));
}

const router = Router();

const summaryQueryRules = [
  query('start').optional().isISO8601().withMessage('start must be a valid ISO8601 date'),
  query('end').optional().isISO8601().withMessage('end must be a valid ISO8601 date'),
  query('tz').optional().isString().isLength({ max: 64 }).withMessage('tz must be an IANA time zone name'),
];

router.get('/summary', summaryQueryRules, handleValidationErrors, getInsightsSummaryController);

// Server-Sent Events: the same summary, pushed again whenever the data changes.
router.get('/stream', summaryQueryRules, handleValidationErrors, streamSummaryController);

router.get(
  '/meetings/:id',
  [param('id').isInt({ min: 1 }).withMessage('Meeting id must be a positive integer')],
  handleValidationErrors,
  getMeetingInsightsController
);

export default router;
