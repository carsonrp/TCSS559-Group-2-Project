import { useEffect, useRef, useState } from 'react';
import { AiError, AiMode, AiStep } from '../api/ai';

/** Seconds since `running` became true, for "Thinking… 12 s". */
export function useElapsed(running: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    setSeconds(0);
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return seconds;
}

/**
 * Runs one AI request at a time with cancel support. The request is aborted
 * when the component unmounts (the panel closes) or `cancel` is called.
 */
export function useAiRequest<T>() {
  const controller = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<{ message: string; requestId: string | null } | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  async function run(call: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setRunning(true);
    setError(null);
    try {
      return await call(current.signal);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError({ message: (err as Error).message, requestId: err instanceof AiError ? err.requestId : null });
      }
      return null;
    } finally {
      if (controller.current === current) {
        controller.current = null;
        setRunning(false);
      }
    }
  }

  function cancel() {
    controller.current?.abort();
    controller.current = null;
    setRunning(false);
  }

  return { run, cancel, running, error, setError };
}

export function Thinking({ seconds, onCancel, what }: { seconds: number; onCancel: () => void; what: string }) {
  return (
    <div className="ai-thinking" role="status">
      <span className="ai-spinner" aria-hidden="true" />
      <span>
        {what}… {seconds} s<span className="muted"> (can take up to a minute)</span>
      </span>
      <button type="button" className="btn btn-small" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

export function ModeBadge({ mode }: { mode: AiMode }) {
  return mode === 'mock' ? (
    <span className="ai-badge ai-badge-mock" title="No LLM is configured: simple rules stand in for the model">
      Mock mode: simple rules, not a real AI model
    </span>
  ) : (
    <span className="ai-badge">AI-generated: check before acting on it</span>
  );
}

export function AiErrorMessage({ error }: { error: { message: string; requestId: string | null } }) {
  return (
    <p className="form-error">
      {error.message}
      {error.requestId && <span className="ai-request-id"> Request id: {error.requestId}</span>}
    </p>
  );
}

/** Collapsed run details: request id and each step with its latency and tokens. */
export function RunDetails({ requestId, steps }: { requestId: string; steps: AiStep[] }) {
  return (
    <details className="ai-details">
      <summary>Details</summary>
      <p className="ai-request-id">Request id: {requestId}</p>
      <ol className="ai-steps">
        {steps.map((s, i) => (
          <li key={i} className={s.status === 'error' ? 'ai-step-error' : ''}>
            <code>{s.step}</code> · {s.latency_ms} ms
            {s.prompt_tokens !== undefined && ` · ${s.prompt_tokens + (s.completion_tokens ?? 0)} tokens`}
            {s.error && ` · ${s.error}`}
          </li>
        ))}
      </ol>
    </details>
  );
}
