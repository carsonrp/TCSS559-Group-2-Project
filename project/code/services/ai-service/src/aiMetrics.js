import { counter, histogram } from './metrics.js';

// AI usage metrics, collected by ops-service (Prometheus) from GET /metrics
// and shown in the "AI usage" panel of the frontend's Service analytics page.
export const chainRequests = counter(
  'ai_chain_requests_total',
  'AI chain requests, by chain, mode (live or mock) and result.',
  ['chain', 'mode', 'result']
);
export const chainDuration = histogram(
  'ai_chain_duration_seconds',
  'AI chain duration in seconds.',
  ['chain'],
  [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60]
);
export const llmRequests = counter('ai_llm_requests_total', 'Calls to the LLM provider, by result.', ['result']);
export const llmLatency = histogram(
  'ai_llm_latency_seconds',
  'LLM provider call latency in seconds.',
  [],
  [0.25, 0.5, 1, 2, 4, 8, 15, 30]
);
export const llmTokens = counter('ai_llm_tokens_total', 'LLM tokens used, by type (prompt or completion).', ['type']);
export const toolCalls = counter('ai_tool_calls_total', 'Chain 2 tool calls, by tool and result.', ['tool', 'result']);
