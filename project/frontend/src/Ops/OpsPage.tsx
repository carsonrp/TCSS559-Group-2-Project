import { useCallback, useEffect, useState } from 'react';
import { byLabel, GRAFANA_URL, promQuery, promRange, PromSeries } from '../api/ops';
import AiUsagePanel from './AiUsagePanel';
import '../Insights/Insights.css';
import './Ops.css';

// Service analytics from ops-service (Prometheus), refreshed every 10 seconds.
// Rates use 5-minute windows, so new traffic takes a moment to show up.

const REFRESH_MS = 10000;

const SERVICES: { job: string; label: string }[] = [
  { job: 'monolith', label: 'Monolith (gateway)' },
  { job: 'calendar-service', label: 'Calendar' },
  { job: 'notification-service', label: 'Notification' },
  { job: 'insights-service', label: 'Insights' },
  { job: 'graphql-service', label: 'GraphQL' },
  { job: 'ai-service', label: 'AI' },
];

const QUERIES = {
  up: 'up',
  rps: 'sum by (job) (rate(http_requests_total[5m]))',
  errors: 'sum by (job) (rate(http_requests_total{status=~"5.."}[5m]))',
  p95: 'histogram_quantile(0.95, sum by (job, le) (rate(http_request_duration_seconds_bucket[5m])))',
  memory: 'process_resident_memory_bytes',
  uptime: 'time() - process_start_time_seconds',
  routes: 'topk(10, sum by (job, method, route) (rate(http_requests_total[5m])) > 0)',
  graphql: 'sum by (operation, result) (rate(graphql_operations_total[5m])) > 0',
  streams: 'sum(insights_sse_connections)',
  history: 'sum by (job) (rate(http_requests_total[1m]))',
};

interface Snapshot {
  up: Map<string, number>;
  rps: Map<string, number>;
  errors: Map<string, number>;
  p95: Map<string, number>;
  memory: Map<string, number>;
  uptime: Map<string, number>;
  routes: PromSeries[];
  graphql: PromSeries[];
  streams: number | null;
  history: Map<string, number[]>;
  at: Date;
}

async function loadSnapshot(): Promise<Snapshot> {
  const [up, rps, errors, p95, memory, uptime, routes, graphql, streams, history] = await Promise.all([
    promQuery(QUERIES.up),
    promQuery(QUERIES.rps),
    promQuery(QUERIES.errors),
    promQuery(QUERIES.p95),
    promQuery(QUERIES.memory),
    promQuery(QUERIES.uptime),
    promQuery(QUERIES.routes),
    promQuery(QUERIES.graphql),
    promQuery(QUERIES.streams),
    promRange(QUERIES.history, 30, 30),
  ]);
  const historyByJob = new Map<string, number[]>();
  history.forEach((s) => historyByJob.set(s.metric.job, (s.values ?? []).map(([, v]) => Number(v))));
  return {
    up: byLabel(up),
    rps: byLabel(rps),
    errors: byLabel(errors),
    p95: byLabel(p95),
    memory: byLabel(memory),
    uptime: byLabel(uptime),
    routes,
    graphql,
    streams: streams[0]?.value ? Number(streams[0].value[1]) : null,
    history: historyByJob,
    at: new Date(),
  };
}

const finite = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);

function formatRate(n: number | undefined) {
  if (!finite(n)) return '—';
  if (n === 0) return '0';
  return n < 0.01 ? '<0.01' : n.toFixed(2);
}

function formatMs(seconds: number | undefined) {
  if (!finite(seconds)) return '—';
  const ms = seconds * 1000;
  return ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
}

function formatBytes(bytes: number | undefined) {
  return finite(bytes) ? `${Math.round(bytes / 1048576)} MB` : '—';
}

function formatUptime(seconds: number | undefined) {
  if (!finite(seconds)) return '—';
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d`;
}

export default function OpsPage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setSnapshot(await loadSnapshot());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const upCount = snapshot ? SERVICES.filter((s) => snapshot.up.get(s.job) === 1).length : 0;

  return (
    <div className="insights-page ops-page">
      <div className="insights-toolbar">
        <h2 className="insights-range">Service analytics</h2>
        {snapshot && (
          <span
            className={`live-status ${error ? 'reconnecting' : 'live'}`}
            role="status"
            title={`Refreshes every ${REFRESH_MS / 1000} seconds`}
          >
            <span className="live-dot" aria-hidden="true" />
            {error ? 'Refresh failed' : `Updated ${snapshot.at.toLocaleTimeString()}`}
          </span>
        )}
        <a className="btn ops-grafana-link" href={GRAFANA_URL} target="_blank" rel="noreferrer">
          Open Grafana ↗
        </a>
      </div>

      {error && (
        <div className="calendar-error">
          Couldn't load service analytics: {error}
          {!snapshot && ' Is ops-service (Prometheus) running?'}
        </div>
      )}
      {!snapshot && !error && <p className="muted">Loading service analytics…</p>}

      {snapshot && (
        <>
          <div className="stat-tiles">
            <Tile label="Services up" value={`${upCount} / ${SERVICES.length}`} warn={upCount < SERVICES.length} />
            <Tile label="Requests / s" value={formatRate(sum(snapshot.rps))} note="all services, last 5 min" />
            <Tile
              label="5xx errors / s"
              value={formatRate(sum(snapshot.errors))}
              note="all services, last 5 min"
              warn={sum(snapshot.errors) > 0}
            />
            <Tile label="Live insights streams" value={snapshot.streams === null ? '—' : String(snapshot.streams)} note="open SSE connections" />
          </div>

          <section className="insights-card">
            <h3>Services</h3>
            <table className="insights-table ops-table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Status</th>
                  <th className="num">Requests / s</th>
                  <th className="num">5xx errors</th>
                  <th className="num">p95 response</th>
                  <th className="num">Memory</th>
                  <th className="num">Uptime</th>
                  <th>Last 30 min</th>
                </tr>
              </thead>
              <tbody>
                {SERVICES.map(({ job, label }) => {
                  const up = snapshot.up.get(job);
                  const rps = snapshot.rps.get(job);
                  const errs = snapshot.errors.get(job);
                  const share = finite(rps) && rps > 0 && finite(errs) ? errs / rps : undefined;
                  return (
                    <tr key={job}>
                      <td>
                        {label}
                        <div className="muted ops-job">{job}</div>
                      </td>
                      <td>
                        <span className={`ops-badge ${up === 1 ? 'up' : up === 0 ? 'down' : 'unknown'}`}>
                          {up === 1 ? 'Up' : up === 0 ? 'Down' : 'No data'}
                        </span>
                      </td>
                      <td className="num">{formatRate(rps)}</td>
                      <td className={`num ${share ? 'ops-warn' : ''}`}>{share === undefined ? '—' : `${(share * 100).toFixed(1)}%`}</td>
                      <td className="num">{formatMs(snapshot.p95.get(job))}</td>
                      <td className="num">{formatBytes(snapshot.memory.get(job))}</td>
                      <td className="num">{formatUptime(snapshot.uptime.get(job))}</td>
                      <td>
                        <Sparkline values={snapshot.history.get(job) ?? []} label={`${label} requests per second`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <div className="insights-grid">
            <section className="insights-card">
              <h3>Busiest routes</h3>
              {snapshot.routes.length === 0 ? (
                <p className="muted">No traffic in the last 5 minutes.</p>
              ) : (
                <table className="insights-table">
                  <thead>
                    <tr>
                      <th>Route</th>
                      <th>Service</th>
                      <th className="num">Requests / s</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.routes.map((s) => (
                      <tr key={`${s.metric.job}-${s.metric.method}-${s.metric.route}`}>
                        <td>
                          <code className="ops-route">
                            {s.metric.method} {s.metric.route}
                          </code>
                        </td>
                        <td>{s.metric.job}</td>
                        <td className="num">{formatRate(Number(s.value?.[1]))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <AiUsagePanel />

            <section className="insights-card">
              <h3>GraphQL operations</h3>
              {snapshot.graphql.length === 0 ? (
                <p className="muted">No GraphQL operations in the last 5 minutes.</p>
              ) : (
                <table className="insights-table">
                  <thead>
                    <tr>
                      <th>Operation</th>
                      <th>Result</th>
                      <th className="num">Per second</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.graphql.map((s) => (
                      <tr key={`${s.metric.operation}-${s.metric.result}`}>
                        <td>
                          <code className="ops-route">{s.metric.operation}</code>
                        </td>
                        <td className={s.metric.result === 'error' ? 'ops-warn' : ''}>{s.metric.result}</td>
                        <td className="num">{formatRate(Number(s.value?.[1]))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function sum(values: Map<string, number>) {
  let total = 0;
  values.forEach((v) => {
    if (Number.isFinite(v)) total += v;
  });
  return total;
}

function Tile({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className={`stat-tile${warn ? ' stat-warn' : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </div>
  );
}

function Sparkline({ values, label }: { values: number[]; label: string }) {
  const width = 120;
  const height = 28;
  const points = values.filter(Number.isFinite);
  if (points.length < 2) return <span className="muted">—</span>;
  const max = Math.max(...points, 0.0001);
  const step = width / (points.length - 1);
  const path = points.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`).join(' ');
  return (
    <svg className="ops-sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <polyline points={path} fill="none" />
    </svg>
  );
}
