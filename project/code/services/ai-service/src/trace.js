import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

// Records every step of one chain run (service, LLM or tool call) with its
// status and latency. Each step is logged as one JSON line and returned to
// the caller in the response's `steps`.
export function createTrace(chain, log = (line) => console.log(JSON.stringify(line))) {
  const requestId = randomUUID();
  const steps = [];

  async function step(name, fn) {
    const record = { step: name, status: 'ok', latency_ms: 0 };
    const started = performance.now();
    try {
      return await fn(record);
    } catch (error) {
      record.status = 'error';
      record.error = error.code ?? error.message;
      throw error;
    } finally {
      record.latency_ms = Math.round(performance.now() - started);
      steps.push(record);
      log({ level: record.status === 'ok' ? 'info' : 'warn', event: 'ai.chain.step', chain, request_id: requestId, ...record });
    }
  }

  return { chain, requestId, steps, step, log };
}

export function traceMonolith(monolith, trace) {
  return Object.fromEntries(
    Object.entries(monolith).map(([name, fn]) => [name, (...args) => trace.step(`monolith.${name}`, () => fn(...args))])
  );
}

const tokensOf = (usage) => ({
  prompt_tokens: usage?.prompt_tokens ?? 0,
  completion_tokens: usage?.completion_tokens ?? 0,
});

export function traceLlm(llm, trace) {
  return {
    mode: llm.mode,
    completeJson: (messages, mockOutput) =>
      trace.step(llm.mode === 'mock' ? 'llm.mock' : 'llm.complete', (record) =>
        llm.completeJson(messages, mockOutput, { onUsage: (usage) => Object.assign(record, tokensOf(usage)) })
      ),
    chat: (messages, tools) =>
      trace.step('llm.chat', (record) =>
        llm.chat(messages, tools, { onUsage: (usage) => Object.assign(record, tokensOf(usage)) })
      ),
  };
}
