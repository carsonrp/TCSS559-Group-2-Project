import { useCallback, useEffect, useState } from 'react';
import { promQuery, promRange, PromSeries } from '../api/ops';

// AI usage from the AI service's /metrics (ai_* series), collected by
// ops-service (Prometheus): requests, latency, tokens and failures.

const REFRESH_MS = 10000;
const WINDOW_MIN = 60;
const STEP_S = 300;

const QUERIES = {
  requests: 'sum(increase(ai_chain_requests_total[1h]))',
  failures: 'sum(increase(ai_chain_requests_total{result!="ok"}[1h]))',
  mock: 'sum(increase(ai_chain_requests_total{mode="mock"}[1h]))',
  latency: 'sum(ai_llm_latency_seconds_sum) / sum(ai_llm_latency_seconds_count)',
  tokens: 'sum(increase(ai_llm_tokens_total[1h]))',
  history: 'sum by (result) (increase(ai_chain_requests_total[5m]))',
};

interface Usage {
  requests: number;
  failures: number;
  mock: number;
  latency: number;
  tokens: number;
  ok: number[];
  failed: number[];
}

const first = (series: PromSeries[]) => {
  const value = Number(series[0]?.value?.[1]);
  return Number.isFinite(value) ? value : 0;
};

async function loadUsage(): Promise<Usage> {
  const [requests, failures, mock, latency, tokens, history] = await Promise.all([
    promQuery(QUERIES.requests),
    promQuery(QUERIES.failures),
    promQuery(QUERIES.mock),
    promQuery(QUERIES.latency),
    promQuery(QUERIES.tokens),
    promRange(QUERIES.history, WINDOW_MIN, STEP_S),
  ]);
  const buckets = WINDOW_MIN * 60 / STEP_S + 1;
  const ok = new Array(buckets).fill(0);
  const failed = new Array(buckets).fill(0);
  history.forEach((s) => {
    const target = s.metric.result === 'ok' ? ok : failed;
    (s.values ?? []).slice(-buckets).forEach(([, v], i, all) => {
      const value = Number(v);
      if (Number.isFinite(value)) target[buckets - all.length + i] += value;
    });
  });
  return {
    requests: first(requests),
    failures: first(failures),
    mock: first(mock),
    latency: first(latency),
    tokens: first(tokens),
    ok,
    failed,
  };
}

export default function AiUsagePanel() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setUsage(await loadUsage());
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

  return (
    <section className="insights-card">
      <h3>AI usage (last hour)</h3>
      {error && <p className="calendar-error">Couldn't load AI usage: {error}</p>}
      {!usage && !error && <p className="muted">Loading AI usage…</p>}
      {usage && (
        <>
          <div className="stat-tiles">
            <Stat label="AI requests" value={Math.round(usage.requests).toString()} note={`${Math.round(usage.mock)} in mock mode`} />
            <Stat label="Avg LLM latency" value={usage.latency ? `${usage.latency.toFixed(2)} s` : '—'} note="since the service started" />
            <Stat label="Tokens" value={Math.round(usage.tokens).toLocaleString()} />
            <Stat label="Failures and fallbacks" value={Math.round(usage.failures).toString()} warn={usage.failures > 0} />
          </div>
          <AiRequestsChart ok={usage.ok} failed={usage.failed} />
        </>
      )}
    </section>
  );
}

function Stat({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className={`stat-tile${warn ? ' stat-warn' : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </div>
  );
}

function AiRequestsChart({ ok, failed }: { ok: number[]; failed: number[] }) {
  const width = 600;
  const height = 140;
  const barGap = 4;
  const max = Math.max(1, ...ok.map((v, i) => v + failed[i]));
  const barWidth = width / ok.length - barGap;
  const scale = (v: number) => (v / max) * (height - 20);
  return (
    <figure className="ai-usage-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="AI requests per 5 minutes, last hour">
        {ok.map((v, i) => {
          const x = i * (barWidth + barGap);
          const okH = scale(v);
          const failH = scale(failed[i]);
          return (
            <g key={i}>
              <rect className="ai-bar-ok" x={x} y={height - okH} width={barWidth} height={okH}>
                <title>{`${Math.round(v)} succeeded`}</title>
              </rect>
              <rect className="ai-bar-failed" x={x} y={height - okH - failH} width={barWidth} height={failH}>
                <title>{`${Math.round(failed[i])} failed or fell back`}</title>
              </rect>
            </g>
          );
        })}
      </svg>
      <figcaption className="muted">
        AI requests per 5 minutes: <span className="ai-key-ok">succeeded</span> and{' '}
        <span className="ai-key-failed">failed or fell back</span>. Max {Math.round(max)}.
      </figcaption>
    </figure>
  );
}
