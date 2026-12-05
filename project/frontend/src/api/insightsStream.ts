import { clearSession, getToken } from './auth';
import { API_URL, ApiError, InsightsSummary, insightsSummaryParams } from './meetings';

// Live insights over Server-Sent Events.
//
// EventSource can't send an Authorization header, so this reads the
// text/event-stream response with fetch and parses it here. It reconnects with
// a growing delay (using the server's `retry:` hint as the starting point) and
// stops for good on 401 or a validation error.

export type StreamStatus = 'connecting' | 'live' | 'reconnecting';

interface Handlers {
  onSummary: (summary: InsightsSummary) => void;
  onStatus: (status: StreamStatus) => void;
  onError: (message: string) => void;
}

interface SseEvent {
  event: string;
  data: string;
}

/** Splits a text/event-stream body into events, as defined by the SSE spec. */
export function createSseParser(onEvent: (event: SseEvent) => void, onRetry?: (ms: number) => void) {
  let buffer = '';
  let event = '';
  let data: string[] = [];

  return (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r\n|\r|\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line === '') {
        if (data.length) onEvent({ event: event || 'message', data: data.join('\n') });
        event = '';
        data = [];
        continue;
      }
      if (line.startsWith(':')) continue; // heartbeat comment
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      else if (field === 'retry' && /^\d+$/.test(value)) onRetry?.(Number(value));
    }
  };
}

/** Opens the stream for a range. Returns a function that closes it. */
export function subscribeInsightsSummary(start: Date, end: Date, handlers: Handlers) {
  const controller = new AbortController();
  let baseDelay = 3000;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const url = `${API_URL}/api/insights/stream?${insightsSummaryParams(start, end)}`;

  const connect = async () => {
    handlers.onStatus(attempt === 0 ? 'connecting' : 'reconnecting');
    const token = getToken();
    try {
      const response = await fetch(url, {
        headers: { Accept: 'text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        signal: controller.signal,
        cache: 'no-store',
      });

      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null);
        const message = body?.error?.message || `Live insights failed (${response.status})`;
        if (response.status === 401) {
          clearSession();
          return;
        }
        // A bad request won't fix itself by retrying.
        if (response.status >= 400 && response.status < 500) {
          handlers.onError(message);
          return;
        }
        throw new ApiError(message, response.status);
      }

      const parse = createSseParser(
        ({ event, data }) => {
          if (event === 'summary') {
            attempt = 0;
            handlers.onStatus('live');
            handlers.onSummary(JSON.parse(data).data as InsightsSummary);
          } else if (event === 'error') {
            handlers.onError(JSON.parse(data).message ?? 'Live insights error');
          }
        },
        (ms) => {
          baseDelay = ms;
        }
      );

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        parse(decoder.decode(value, { stream: true }));
      }
      throw new Error('Live insights connection closed');
    } catch (error) {
      if (closed || controller.signal.aborted) return;
      attempt += 1;
      handlers.onStatus('reconnecting');
      if (attempt >= 3) handlers.onError((error as Error).message);
      const delay = Math.min(baseDelay * 2 ** Math.min(attempt - 1, 3), 30000);
      timer = setTimeout(connect, delay);
    }
  };

  connect();

  return () => {
    closed = true;
    clearTimeout(timer);
    controller.abort();
  };
}
