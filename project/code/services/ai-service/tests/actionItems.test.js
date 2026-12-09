import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createLiveClient, createLlmClient, createMockClient } from '../src/llm/client.js';
import { UpstreamError } from '../src/tools/monolith.js';
import { isIsoDate, validateItems } from '../src/validate.js';

const meeting = {
  id: 11,
  title: 'Roadmap review',
  start_time: '2026-12-04T17:00:00.000Z',
  organizer_id: 1,
  organizer: { name: 'Alice Chen' },
  attendees: [
    { user_id: 2, name: 'Daniel Park' },
    { user_id: 4, name: 'Marcus Lee' },
  ],
};
const participants = [
  { id: 1, name: 'Alice Chen' },
  { id: 2, name: 'Daniel Park' },
  { id: 4, name: 'Marcus Lee' },
];
const notes = 'We reviewed the roadmap. Daniel will send the roadmap summary after the call. Marcus will book the design review by 2026-12-11.';

function fakeMonolith({ rejectOwner } = {}) {
  const saved = [];
  let nextId = 6;
  return {
    saved,
    async getMeeting(id) {
      if (id !== 11) throw new UpstreamError(404, 'MEETING_NOT_FOUND', 'Meeting not found');
      return meeting;
    },
    async createActionItem(meetingId, item) {
      if (item.owner_id === rejectOwner) throw new UpstreamError(422, 'OWNER_NOT_PARTICIPANT', 'Not a participant');
      const record = { id: nextId++, ...item, source_meeting_id: meetingId, status: 'proposed' };
      saved.push(record);
      return record;
    },
  };
}

async function post(app, body, token = 'Bearer test-token') {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/chains/action-items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: token } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

test('validateItems keeps a valid item', () => {
  const { accepted, rejected } = validateItems(
    [{ description: 'Send summary', owner_id: 2, due_date: null, evidence_quote: 'Daniel will send the roadmap summary after the call.' }],
    { notes, participants }
  );
  assert.equal(accepted.length, 1);
  assert.equal(rejected.length, 0);
});

test('validateItems matches a quote with typographic quotes and hyphens', () => {
  const { accepted } = validateItems(
    [{ description: 'x', owner_id: 2, evidence_quote: 'Daniel will send the road\u2011map summary' }],
    { notes: 'Daniel will send the road-map summary after the call.', participants }
  );
  assert.equal(accepted.length, 1);
});

test('validateItems rejects an owner who did not attend', () => {
  const { rejected } = validateItems(
    [{ description: 'x', owner_id: 9, evidence_quote: 'We reviewed the roadmap.' }],
    { notes, participants }
  );
  assert.equal(rejected[0].reason, 'OWNER_NOT_PARTICIPANT');
});

test('validateItems rejects a quote that is not in the notes', () => {
  const { rejected } = validateItems(
    [{ description: 'x', owner_id: 2, evidence_quote: 'Daniel promised a budget.' }],
    { notes, participants }
  );
  assert.equal(rejected[0].reason, 'QUOTE_NOT_IN_NOTES');
});

test('validateItems rejects a date that is not ISO 8601', () => {
  const { rejected } = validateItems(
    [{ description: 'x', owner_id: 4, due_date: 'Friday', evidence_quote: 'We reviewed the roadmap.' }],
    { notes, participants }
  );
  assert.equal(rejected[0].reason, 'INVALID_DUE_DATE');
  assert.equal(isIsoDate('2026-02-30'), false);
  assert.equal(isIsoDate('2026-12-11'), true);
});

test('mock mode creates proposed items from the notes', async () => {
  const monolith = fakeMonolith();
  const res = await post(createApp({ llm: createMockClient(), monolith }), { meeting_id: 11, notes });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.mode, 'mock');
  assert.deepEqual(res.body.data.created.map((i) => i.owner_id), [2, 4]);
  assert.equal(res.body.data.created[1].due_date, '2026-12-11');
  assert.ok(monolith.saved.every((i) => i.origin === 'ai'));
});

test('save false returns proposals without saving', async () => {
  const monolith = fakeMonolith();
  const res = await post(createApp({ llm: createMockClient(), monolith }), { meeting_id: 11, notes, save: false });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.proposed.length, 2);
  assert.equal(monolith.saved.length, 0);
});

test('an item the monolith rejects is reported, not fatal', async () => {
  const monolith = fakeMonolith({ rejectOwner: 4 });
  const res = await post(createApp({ llm: createMockClient(), monolith }), { meeting_id: 11, notes });
  assert.equal(res.body.data.created.length, 1);
  assert.equal(res.body.data.rejected[0].reason, 'OWNER_NOT_PARTICIPANT');
});

test('live LLM failure is retried once, then 503 with nothing saved', async () => {
  let calls = 0;
  const http = { post: async () => { calls += 1; throw new Error('timeout'); } };
  const llm = createLiveClient({ url: 'http://llm', key: 'k', model: 'm', http });
  const monolith = fakeMonolith();
  const res = await post(createApp({ llm, monolith }), { meeting_id: 11, notes });
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'LLM_UNAVAILABLE');
  assert.equal(calls, 2);
  assert.equal(monolith.saved.length, 0);
});

test('live LLM output with invented items is filtered', async () => {
  const content = JSON.stringify({
    items: [
      { description: 'Send summary', owner_id: 2, due_date: null, evidence_quote: 'Daniel will send the roadmap summary after the call.' },
      { description: 'Hire a designer', owner_id: 1, due_date: null, evidence_quote: 'Alice will hire a designer.' },
    ],
  });
  const http = { post: async () => ({ data: { choices: [{ message: { content: `Here you go:\n${content}` } }] } }) };
  const llm = createLiveClient({ url: 'http://llm', key: 'k', model: 'm', http });
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 11, notes });
  assert.equal(res.body.data.mode, 'live');
  assert.equal(res.body.data.created.length, 1);
  assert.equal(res.body.data.rejected[0].reason, 'QUOTE_NOT_IN_NOTES');
});

test('request checks: token, body, unknown meeting', async () => {
  const app = () => createApp({ llm: createMockClient(), monolith: fakeMonolith() });
  assert.equal((await post(app(), { meeting_id: 11, notes }, null)).status, 401);
  assert.equal((await post(app(), { meeting_id: 'x', notes })).status, 422);
  assert.equal((await post(app(), { meeting_id: 11, notes: '' })).status, 422);
  assert.equal((await post(app(), '{bad json')).status, 400);
  const missing = await post(app(), { meeting_id: 99, notes });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'MEETING_NOT_FOUND');
});

test('the response lists each step with its latency, and /metrics counts the run', async () => {
  const content = JSON.stringify({ items: [{ description: 'Send summary', owner_id: 2, due_date: null, evidence_quote: 'Daniel will send the roadmap summary after the call.' }] });
  const http = { post: async () => ({ data: { choices: [{ message: { content } }], usage: { prompt_tokens: 120, completion_tokens: 30 } } }) };
  const app = createApp({ llm: createLiveClient({ url: 'http://llm', key: 'k', model: 'm', http }), monolith: fakeMonolith() });
  const res = await post(app, { meeting_id: 11, notes });
  const steps = res.body.data.steps;
  assert.deepEqual(steps.map((s) => s.step), ['monolith.getMeeting', 'llm.complete', 'monolith.createActionItem']);
  assert.ok(steps.every((s) => s.status === 'ok' && Number.isInteger(s.latency_ms)));
  assert.equal(steps[1].prompt_tokens, 120);
  assert.match(res.body.data.request_id, /^[0-9a-f-]{36}$/);

  const server = app.listen(0);
  const text = await (await fetch(`http://127.0.0.1:${server.address().port}/metrics`)).text();
  server.close();
  assert.match(text, /ai_chain_requests_total\{chain="action_items",mode="live",result="ok"\} \d+/);
  assert.match(text, /ai_llm_tokens_total\{type="prompt"\} \d+/);
});

test('AI_MOCK=true selects mock mode even with LLM settings', () => {
  const llm = createLlmClient({ AI_MOCK: 'true', LLM_API_URL: 'u', LLM_API_KEY: 'k', LLM_MODEL: 'm' });
  assert.equal(llm.mode, 'mock');
  assert.equal(createLlmClient({ LLM_API_URL: 'u', LLM_API_KEY: 'k', LLM_MODEL: 'm' }).mode, 'live');
});
