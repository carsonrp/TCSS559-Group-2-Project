import { Router } from 'express';
import { env } from '../../common/config/env.js';
import AppError from '../../common/errors/AppError.js';

// Service analytics: the only way to reach ops-service (Prometheus).
//
// Prometheus is not published on any host port and sits on the private "ops"
// Docker network (see docker-compose.yml), so every read goes through here.
// app.js mounts this router behind authenticateJWT() and requireRole('admin'):
// callers need the JWT the Monolith issues at POST /api/auth/login, for an admin.
//
// Only read-only Prometheus HTTP API endpoints are forwarded, each with its own
// parameter allowlist. Admin, lifecycle and write endpoints are never reachable.
//
//   GET /api/ops/query?query=&time=
//   GET /api/ops/query_range?query=&start=&end=&step=
//   GET /api/ops/series?match[]=&start=&end=
//   GET /api/ops/labels?match[]=&start=&end=
//   GET /api/ops/label/:name/values?match[]=&start=&end=
//   GET /api/ops/targets?state=
//   GET /api/ops/metadata?metric=&limit=
//   GET /api/ops/status/buildinfo
//
// Responses are Prometheus's own: { status: "success", data: ... }.

const opsRouter = Router();

const MAX_QUERY_LENGTH = 2000;
const MAX_MATCHERS = 10;
const MAX_RANGE_SECONDS = 31 * 24 * 60 * 60; // more than the retention (OPS_RETENTION, 7d)
const MAX_POINTS = 11000; // Prometheus's own limit per series
const TIMEOUT_MS = 10000;

const invalid = (message, field) => new AppError(message, 422, 'VALIDATION_ERROR', { field });

/** Unix seconds (as a number) for Prometheus time parameters: Unix seconds or RFC 3339. */
function parseTime(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw invalid(`${field} must be a Unix timestamp or an RFC 3339 date-time`, field);
  const seconds = /^\d+(\.\d+)?$/.test(value) ? Number(value) : Date.parse(value) / 1000;
  if (!Number.isFinite(seconds)) throw invalid(`${field} must be a Unix timestamp or an RFC 3339 date-time`, field);
  return seconds;
}

/** Step in seconds: a number of seconds or a Prometheus duration such as 30s, 5m or 1h. */
function parseStep(value) {
  const m = typeof value === 'string' ? /^(\d+(?:\.\d+)?)(ms|s|m|h|d)?$/.exec(value) : null;
  if (!m) throw invalid('step must be seconds or a duration such as 30s, 5m or 1h', 'step');
  const factor = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 }[m[2] ?? 's'];
  return Number(m[1]) * factor;
}

function checkQuery(q) {
  if (typeof q.query !== 'string' || !q.query.trim() || q.query.length > MAX_QUERY_LENGTH) {
    throw invalid(`query must be a PromQL expression of 1 to ${MAX_QUERY_LENGTH} characters`, 'query');
  }
}

// Express's query parser turns "match[]=a&match[]=b" into req.query.match = ['a', 'b'].
const matcherValue = (q) => q['match[]'] ?? q.match;

function checkMatchers(q, { required = false } = {}) {
  const raw = matcherValue(q);
  const matchers = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  if (required && matchers.length === 0) throw invalid('match[] is required', 'match[]');
  if (matchers.length > MAX_MATCHERS || matchers.some((m) => typeof m !== 'string' || !m.trim() || m.length > MAX_QUERY_LENGTH)) {
    throw invalid(`match[] takes 1 to ${MAX_MATCHERS} series selectors`, 'match[]');
  }
}

function checkOptionalRange(q) {
  const start = q.start === undefined ? null : parseTime(q.start, 'start');
  const end = q.end === undefined ? null : parseTime(q.end, 'end');
  if (start != null && end != null && end < start) throw invalid('end must not be before start', 'end');
}

// endpoint -> allowed parameters and checks
const ENDPOINTS = {
  query: {
    params: ['query', 'time'],
    check(q) {
      checkQuery(q);
      if (q.time !== undefined) parseTime(q.time, 'time');
    },
  },
  query_range: {
    params: ['query', 'start', 'end', 'step'],
    check(q) {
      checkQuery(q);
      const start = parseTime(q.start, 'start');
      const end = parseTime(q.end, 'end');
      const step = parseStep(q.step);
      if (end < start) throw invalid('end must not be before start', 'end');
      if (end - start > MAX_RANGE_SECONDS) throw invalid('The range can be at most 31 days', 'start');
      if (step < 1) throw invalid('step must be at least 1 second', 'step');
      if ((end - start) / step > MAX_POINTS) throw invalid(`The range divided by step can be at most ${MAX_POINTS} points`, 'step');
    },
  },
  series: { params: ['match[]', 'start', 'end'], check: (q) => { checkMatchers(q, { required: true }); checkOptionalRange(q); } },
  labels: { params: ['match[]', 'start', 'end'], check: (q) => { checkMatchers(q); checkOptionalRange(q); } },
  label_values: { params: ['match[]', 'start', 'end'], check: (q) => { checkMatchers(q); checkOptionalRange(q); } },
  targets: {
    params: ['state'],
    check(q) {
      if (q.state !== undefined && !['active', 'dropped', 'any'].includes(q.state)) throw invalid('state must be active, dropped or any', 'state');
    },
  },
  metadata: {
    params: ['metric', 'limit'],
    check(q) {
      if (q.metric !== undefined && (typeof q.metric !== 'string' || !/^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(q.metric))) throw invalid('metric must be a metric name', 'metric');
      if (q.limit !== undefined && !/^\d{1,5}$/.test(String(q.limit))) throw invalid('limit must be a number', 'limit');
    },
  },
  buildinfo: { params: [], check() {} },
};

function forward(endpoint, prometheusPath) {
  const spec = ENDPOINTS[endpoint];
  return async (req, res, next) => {
    if (!env.OPS_PROMETHEUS_URL) {
      return next(new AppError('ops-service (Prometheus) URL is not configured', 503, 'OPS_SERVICE_UNAVAILABLE'));
    }
    try {
      spec.check(req.query);
    } catch (error) {
      return next(error);
    }

    // Only allowlisted parameters reach Prometheus.
    const params = new URLSearchParams();
    for (const key of spec.params) {
      const value = key === 'match[]' ? matcherValue(req.query) : req.query[key];
      for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
        if (typeof v === 'string') params.append(key, v);
      }
    }
    const path = typeof prometheusPath === 'function' ? prometheusPath(req) : prometheusPath;

    // Who looked at what: one JSON line per read, with the admin's user id.
    console.info(JSON.stringify({ event: 'ops.read', user_id: req.user?.id ?? null, endpoint, at: new Date().toISOString() }));

    let response;
    try {
      const qs = params.toString();
      response = await fetch(new URL(`${path}${qs ? `?${qs}` : ''}`, env.OPS_PROMETHEUS_URL), {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      return next(new AppError('ops-service (Prometheus) is unavailable', 503, 'OPS_SERVICE_UNAVAILABLE', {
        reason: error.message,
      }));
    }

    const payload = await response.json().catch(() => null);
    res.set('Cache-Control', 'no-store');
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

const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

opsRouter.get('/query', forward('query', '/api/v1/query'));
opsRouter.get('/query_range', forward('query_range', '/api/v1/query_range'));
opsRouter.get('/series', forward('series', '/api/v1/series'));
opsRouter.get('/labels', forward('labels', '/api/v1/labels'));
opsRouter.get(
  '/label/:name/values',
  (req, _res, next) => (LABEL_NAME.test(req.params.name) || req.params.name === '__name__' ? next() : next(invalid('name must be a label name', 'name'))),
  forward('label_values', (req) => `/api/v1/label/${req.params.name}/values`)
);
opsRouter.get('/targets', forward('targets', '/api/v1/targets'));
opsRouter.get('/metadata', forward('metadata', '/api/v1/metadata'));
opsRouter.get('/status/buildinfo', forward('buildinfo', '/api/v1/status/buildinfo'));

export default opsRouter;
