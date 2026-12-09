import { performance } from 'node:perf_hooks';
import axios from 'axios';
import { llmLatency, llmRequests, llmTokens } from '../aiMetrics.js';

export class LlmUnavailableError extends Error {}

export function parseJson(content) {
  if (typeof content !== 'string') {
    throw new Error('LLM returned no content');
  }
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('LLM returned no JSON object');
  }
  return JSON.parse(content.slice(start, end + 1));
}

// Calls an OpenAI-compatible chat completions endpoint. A failed call or an
// unusable reply is retried; after the last attempt the chain gets a 503.
export function createLiveClient({ url, key, model, timeoutMs = 15000, retries = 1, http = axios }) {
  async function withRetry(fn) {
    let reason = 'LLM request failed';
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        const status = error.response?.status;
        reason = status
          ? `HTTP ${status}: ${error.response.data?.error?.message ?? 'no message'}`
          : error.message;
        // A bad key or model will not fix itself, so only retry other failures.
        if ([400, 401, 403, 404].includes(status)) break;
      }
    }
    console.error(`LLM call failed: ${reason}`);
    throw new LlmUnavailableError(reason);
  }

  async function send(messages, tools, onUsage) {
    const body = { model, messages, temperature: 0 };
    if (tools) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }
    const started = performance.now();
    let response;
    try {
      response = await http.post(url, body, {
        timeout: timeoutMs,
        headers: { authorization: `Bearer ${key}` },
      });
    } catch (error) {
      llmRequests.inc({ result: error.response?.status === 429 ? 'rate_limited' : 'error' });
      throw error;
    } finally {
      llmLatency.observe({}, (performance.now() - started) / 1000);
    }
    llmRequests.inc({ result: 'ok' });
    const usage = response.data?.usage;
    if (usage) {
      llmTokens.inc({ type: 'prompt' }, usage.prompt_tokens ?? 0);
      llmTokens.inc({ type: 'completion' }, usage.completion_tokens ?? 0);
      onUsage?.(usage);
    }
    const message = response.data?.choices?.[0]?.message;
    if (!message) {
      throw new Error('LLM returned no message');
    }
    return message;
  }

  return {
    mode: 'live',
    completeJson: (messages, _mockOutput, { onUsage } = {}) =>
      withRetry(async () => parseJson((await send(messages, undefined, onUsage)).content)),
    chat: (messages, tools, { onUsage } = {}) => withRetry(() => send(messages, tools, onUsage)),
  };
}

// Mock mode never calls the network; each chain supplies its own mock behavior.
export function createMockClient() {
  return {
    mode: 'mock',
    async completeJson(_messages, mockOutput) {
      return mockOutput();
    },
  };
}

export function createLlmClient(env = process.env) {
  const { AI_MOCK, AI_MODE, LLM_API_URL, LLM_API_KEY, LLM_MODEL, LLM_TIMEOUT_MS } = env;
  if (AI_MOCK === 'true' || AI_MODE === 'mock' || !LLM_API_URL || !LLM_API_KEY || !LLM_MODEL) {
    return createMockClient();
  }
  return createLiveClient({
    url: LLM_API_URL,
    key: LLM_API_KEY,
    model: LLM_MODEL,
    timeoutMs: Number(LLM_TIMEOUT_MS) || 15000,
  });
}
