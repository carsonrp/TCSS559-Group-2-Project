// Prometheus metrics without dependencies (text exposition format 0.0.4).
//
// The same file is copied into every MeetingLoop service (each service is its
// own Docker build), so keep the copies identical. ops-service (Prometheus)
// collects GET /metrics from every service every 15 seconds.
//
// Usage, right after `const app = express()`:
//   installMetrics(app);
// Extra metrics:
//   const ops = counter('graphql_operations_total', 'GraphQL operations', ['operation', 'result']);
//   ops.inc({ operation: 'MeetingInsights', result: 'ok' });
//   gauge('insights_sse_connections', 'Open SSE streams', [], () => subscriberCount());

const metrics = [];

function escapeLabel(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function labelText(labels) {
  const entries = Object.entries(labels);
  if (!entries.length) return '';
  return `{${entries.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',')}}`;
}

function pick(labelNames, labels = {}) {
  const out = {};
  labelNames.forEach((name) => {
    out[name] = labels[name] ?? '';
  });
  return out;
}

function formatValue(value) {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Infinity) return '+Inf';
  if (value === -Infinity) return '-Inf';
  return String(value);
}

function register(metric) {
  if (metrics.some((m) => m.name === metric.name)) {
    throw new Error(`Metric ${metric.name} is already registered`);
  }
  metrics.push(metric);
  return metric;
}

/** A value that only goes up (resets when the process restarts). */
export function counter(name, help, labelNames = []) {
  const series = new Map();
  return register({
    name,
    help,
    type: 'counter',
    inc(labels = {}, amount = 1) {
      const l = pick(labelNames, labels);
      const key = JSON.stringify(l);
      const entry = series.get(key) ?? { labels: l, value: 0 };
      entry.value += amount;
      series.set(key, entry);
    },
    lines() {
      return [...series.values()].map((s) => `${name}${labelText(s.labels)} ${formatValue(s.value)}`);
    },
  });
}

/** A value that goes up and down. `collect` (optional) reads it at scrape time. */
export function gauge(name, help, labelNames = [], collect = null) {
  const series = new Map();
  const set = (labels, value) => {
    const l = pick(labelNames, labels);
    series.set(JSON.stringify(l), { labels: l, value });
  };
  const get = (labels) => series.get(JSON.stringify(pick(labelNames, labels)))?.value ?? 0;
  return register({
    name,
    help,
    type: 'gauge',
    set: (labels = {}, value = 0) => set(labels, value),
    inc: (labels = {}, amount = 1) => set(labels, get(labels) + amount),
    dec: (labels = {}, amount = 1) => set(labels, get(labels) - amount),
    lines() {
      if (collect) {
        const value = collect();
        if (typeof value === 'number') set({}, value);
      }
      return [...series.values()].map((s) => `${name}${labelText(s.labels)} ${formatValue(s.value)}`);
    },
  });
}

/** Observations sorted into cumulative buckets, for percentiles in Prometheus. */
export function histogram(name, help, labelNames = [], buckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]) {
  const series = new Map();
  return register({
    name,
    help,
    type: 'histogram',
    observe(labels = {}, value = 0) {
      const l = pick(labelNames, labels);
      const key = JSON.stringify(l);
      const entry = series.get(key) ?? { labels: l, counts: buckets.map(() => 0), sum: 0, count: 0 };
      buckets.forEach((bound, i) => {
        if (value <= bound) entry.counts[i] += 1;
      });
      entry.sum += value;
      entry.count += 1;
      series.set(key, entry);
    },
    lines() {
      const out = [];
      series.forEach((s) => {
        buckets.forEach((bound, i) => {
          out.push(`${name}_bucket${labelText({ ...s.labels, le: String(bound) })} ${s.counts[i]}`);
        });
        out.push(`${name}_bucket${labelText({ ...s.labels, le: '+Inf' })} ${s.count}`);
        out.push(`${name}_sum${labelText(s.labels)} ${formatValue(s.sum)}`);
        out.push(`${name}_count${labelText(s.labels)} ${s.count}`);
      });
      return out;
    },
  });
}

// ---- Process metrics ----

const startTime = Date.now() / 1000;
gauge('process_start_time_seconds', 'Start time of the process since the Unix epoch in seconds.', [], () => startTime);
gauge('process_resident_memory_bytes', 'Resident memory size in bytes.', [], () => process.memoryUsage().rss);
gauge('nodejs_heap_size_used_bytes', 'Process heap size used from Node.js in bytes.', [], () => process.memoryUsage().heapUsed);
gauge('process_cpu_seconds_total', 'Total user and system CPU time spent in seconds.', [], () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1e6;
});

// ---- HTTP metrics ----

const requests = counter('http_requests_total', 'HTTP requests handled, by method, route pattern and status code.', ['method', 'route', 'status']);
const duration = histogram('http_request_duration_seconds', 'HTTP response time in seconds (Server-Sent Events streams excluded).', ['method', 'route']);
const inFlight = gauge('http_requests_in_flight', 'HTTP requests currently being handled, including open streams.');

const DEFAULT_EXCLUDE = ['/metrics', '/health'];

/**
 * Records every request under its route pattern ("/api/meetings/:id", not
 * "/api/meetings/42"), so the number of series stays small. Requests that
 * match no route are recorded as "unmatched".
 */
export function metricsMiddleware({ exclude = DEFAULT_EXCLUDE } = {}) {
  return (req, res, next) => {
    if (exclude.includes(req.path)) return next();

    // Express sets req.route when a route handles the request; remember the
    // router prefix at that moment (req.baseUrl is reset when routers exit).
    let route;
    let pattern = null;
    Object.defineProperty(req, 'route', {
      configurable: true,
      enumerable: true,
      get: () => route,
      set: (value) => {
        route = value;
        if (value?.path !== undefined) pattern = `${req.baseUrl || ''}${String(value.path)}`;
      },
    });

    const started = process.hrtime.bigint();
    inFlight.inc();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      inFlight.dec();
      const labels = { method: req.method, route: pattern || 'unmatched' };
      requests.inc({ ...labels, status: String(res.statusCode) });
      const isStream = String(res.getHeader('content-type') || '').startsWith('text/event-stream');
      if (!isStream) {
        duration.observe(labels, Number(process.hrtime.bigint() - started) / 1e9);
      }
    };
    res.once('finish', finish);
    res.once('close', finish);
    return next();
  };
}

/** GET /metrics in the Prometheus text format. */
export function metricsHandler(_req, res) {
  const out = [];
  metrics.forEach((m) => {
    out.push(`# HELP ${m.name} ${m.help.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')}`);
    out.push(`# TYPE ${m.name} ${m.type}`);
    out.push(...m.lines());
  });
  res.set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(`${out.join('\n')}\n`);
}

/** Adds the request middleware and GET /metrics. Call before any routes. */
export function installMetrics(app, options) {
  app.use(metricsMiddleware(options));
  app.get('/metrics', metricsHandler);
}
