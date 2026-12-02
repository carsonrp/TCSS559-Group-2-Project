import axios from 'axios';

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
// unparseable reply is retried; after the last attempt the chain gets a 503.
export function createLiveClient({ url, key, model, timeoutMs = 15000, retries = 1, http = axios }) {
  return {
    mode: 'live',
    async completeJson(messages) {
      let lastError;
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
          const response = await http.post(
            url,
            { model, messages, temperature: 0 },
            { timeout: timeoutMs, headers: { authorization: `Bearer ${key}` } }
          );
          return parseJson(response.data?.choices?.[0]?.message?.content);
        } catch (error) {
          lastError = error;
        }
      }
      throw new LlmUnavailableError(lastError?.message ?? 'LLM request failed');
    },
  };
}

// Mock mode never calls the network; each chain supplies its own mock output.
export function createMockClient() {
  return {
    mode: 'mock',
    async completeJson(_messages, mockOutput) {
      return mockOutput();
    },
  };
}

export function createLlmClient(env = process.env) {
  const { AI_MODE, LLM_API_URL, LLM_API_KEY, LLM_MODEL, LLM_TIMEOUT_MS } = env;
  if (AI_MODE === 'mock' || !LLM_API_URL || !LLM_API_KEY || !LLM_MODEL) {
    return createMockClient();
  }
  return createLiveClient({
    url: LLM_API_URL,
    key: LLM_API_KEY,
    model: LLM_MODEL,
    timeoutMs: Number(LLM_TIMEOUT_MS) || 15000,
  });
}
