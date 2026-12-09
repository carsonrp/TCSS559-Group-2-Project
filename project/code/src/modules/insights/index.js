import { Readable } from 'node:stream';
import { Router } from 'express';
import { env } from '../../common/config/env.js';
import AppError from '../../common/errors/AppError.js';

// Meeting Insights runs as the standalone Insights Service
// (services/insights-service). The Monolith keeps the public /api/insights
// paths, authenticates the caller, and forwards GET requests to that service.

const insightRouter = Router();

export async function forwardToInsightsService(req, res, next) {
  if (!env.INSIGHTS_SERVICE_URL) {
    return next(new AppError('Insights Service URL is not configured', 503, 'INSIGHTS_SERVICE_UNAVAILABLE'));
  }

  const target = new URL(`/insights${req.url}`, env.INSIGHTS_SERVICE_URL);
  let response;
  try {
    response = await fetch(target, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    return next(new AppError('Insights Service is unavailable', 503, 'INSIGHTS_SERVICE_UNAVAILABLE', {
      reason: error.message,
    }));
  }

  // Pass the service's status and JSON body through, so 404 and 422 errors
  // reach the client unchanged.
  let payload;
  try {
    payload = await response.json();
  } catch {
    return next(new AppError('Insights Service returned an invalid response', 502, 'INSIGHTS_SERVICE_ERROR', {
      status: response.status,
    }));
  }
  return res.status(response.status).json(payload);
}

/**
 * Server-Sent Events pass-through. The response body is piped as it arrives
 * (no timeout, no buffering) and the upstream request is aborted when the
 * client disconnects.
 */
export async function streamFromInsightsService(req, res, next) {
  if (!env.INSIGHTS_SERVICE_URL) {
    return next(new AppError('Insights Service URL is not configured', 503, 'INSIGHTS_SERVICE_UNAVAILABLE'));
  }

  const upstream = new AbortController();
  res.on('close', () => upstream.abort());

  let response;
  try {
    response = await fetch(new URL(`/insights${req.url}`, env.INSIGHTS_SERVICE_URL), {
      headers: { accept: 'text/event-stream' },
      signal: upstream.signal,
    });
  } catch (error) {
    if (upstream.signal.aborted) return undefined;
    return next(new AppError('Insights Service is unavailable', 503, 'INSIGHTS_SERVICE_UNAVAILABLE', {
      reason: error.message,
    }));
  }

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || !contentType.startsWith('text/event-stream')) {
    // Validation errors and the like come back as JSON: pass them through.
    const payload = await response.json().catch(() => null);
    if (!payload) {
      return next(new AppError('Insights Service returned an invalid response', 502, 'INSIGHTS_SERVICE_ERROR', {
        status: response.status,
      }));
    }
    return res.status(response.status).json(payload);
  }

  res.status(200).set({
    'Content-Type': contentType,
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  const body = Readable.fromWeb(response.body);
  body.on('error', () => res.end());
  body.pipe(res);
  return undefined;
}

insightRouter.get('/stream', streamFromInsightsService);
insightRouter.get('/summary', forwardToInsightsService);
insightRouter.get('/meetings/:id', forwardToInsightsService);

export default insightRouter;
