import { API_URL, ApiError } from './meetings';
import { clearSession, getToken } from './auth';

// Service analytics from ops-service (Prometheus), through the Monolith's
// authenticated /api/ops routes.

export interface PromSeries {
  metric: Record<string, string>;
  /** Instant queries: [unix seconds, value]. */
  value?: [number, string];
  /** Range queries: [[unix seconds, value], ...]. */
  values?: [number, string][];
}

interface PromData {
  resultType: 'vector' | 'matrix' | 'scalar' | 'string';
  result: PromSeries[];
}

async function opsRequest(path: string, params: Record<string, string>): Promise<PromSeries[]> {
  const token = getToken();
  const response = await fetch(`${API_URL}/api/ops/${path}?${new URLSearchParams(params)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const body = await response.json().catch(() => null);
  if (response.status === 401 && token) clearSession();
  if (!response.ok || body?.status !== 'success') {
    throw new ApiError(body?.error?.message || `Request failed (${response.status})`, response.status, body?.error?.details);
  }
  return (body.data as PromData).result;
}

/** PromQL instant query. */
export function promQuery(query: string) {
  return opsRequest('query', { query });
}

/** PromQL range query over the last `minutes`, one point per `stepSeconds`. */
export function promRange(query: string, minutes: number, stepSeconds: number) {
  const end = Date.now() / 1000;
  return opsRequest('query_range', {
    query,
    start: String(end - minutes * 60),
    end: String(end),
    step: String(stepSeconds),
  });
}

/** Instant-query result as label value -> number (NaN kept, so "no traffic" can be told apart). */
export function byLabel(series: PromSeries[], label = 'job') {
  const out = new Map<string, number>();
  series.forEach((s) => {
    if (s.value) out.set(s.metric[label] ?? '', Number(s.value[1]));
  });
  return out;
}

export const GRAFANA_URL = (process.env.REACT_APP_GRAFANA_URL || 'http://localhost:3100').replace(/\/$/, '');
