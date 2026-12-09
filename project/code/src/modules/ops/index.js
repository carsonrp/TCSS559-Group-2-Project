import { Router } from 'express';
import { env } from '../../common/config/env.js';
import AppError from '../../common/errors/AppError.js';

// Service analytics for the frontend Ops tab.
//
// ops-service (Prometheus) is not exposed through nginx. Signed-in users query
// it here: the Monolith checks the JWT and forwards read-only PromQL queries to
// Prometheus's HTTP API. Only these two read endpoints and their documented
// parameters are forwarded.
//
//   GET /api/ops/query?query=&time=
//   GET /api/ops/query_range?query=&start=&end=&step=
//
// Responses are Prometheus's own: { status: "success", data: { resultType, result } }.

const opsRouter = Router();

const ALLOWED = {
  query: ['query', 'time'],
  query_range: ['query', 'start', 'end', 'step'],
};
const MAX_QUERY_LENGTH = 2000;

function forwardTo(endpoint) {
  return async (req, res, next) => {
    if (!env.OPS_PROMETHEUS_URL) {
      return next(new AppError('ops-service (Prometheus) URL is not configured', 503, 'OPS_SERVICE_UNAVAILABLE'));
    }

    const query = req.query.query;
    if (typeof query !== 'string' || !query.trim() || query.length > MAX_QUERY_LENGTH) {
      return next(new AppError(`query must be a PromQL expression of 1 to ${MAX_QUERY_LENGTH} characters`, 422, 'VALIDATION_ERROR', {
        field: 'query',
      }));
    }
    if (endpoint === 'query_range' && ['start', 'end', 'step'].some((k) => typeof req.query[k] !== 'string')) {
      return next(new AppError('start, end and step are required', 422, 'VALIDATION_ERROR'));
    }

    const params = new URLSearchParams();
    ALLOWED[endpoint].forEach((key) => {
      if (typeof req.query[key] === 'string') params.set(key, req.query[key]);
    });

    let response;
    try {
      response = await fetch(new URL(`/api/v1/${endpoint}?${params}`, env.OPS_PROMETHEUS_URL), {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
    } catch (error) {
      return next(new AppError('ops-service (Prometheus) is unavailable', 503, 'OPS_SERVICE_UNAVAILABLE', {
        reason: error.message,
      }));
    }

    const payload = await response.json().catch(() => null);
    if (payload?.status === 'success') {
      return res.status(200).json(payload);
    }
    // Prometheus errors look like { status: "error", errorType, error }.
    const status = response.status >= 400 && response.status < 500 ? 422 : 502;
    return next(new AppError(payload?.error || `Prometheus returned HTTP ${response.status}`, status, 'OPS_QUERY_FAILED', {
      error_type: payload?.errorType ?? null,
    }));
  };
}

opsRouter.get('/query', forwardTo('query'));
opsRouter.get('/query_range', forwardTo('query_range'));

export default opsRouter;
