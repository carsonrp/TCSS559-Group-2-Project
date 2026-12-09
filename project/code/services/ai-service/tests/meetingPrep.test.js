import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createMockClient } from '../src/llm/client.js';
import { UpstreamError } from '../src/tools/monolith.js';

const meeting = {
  id: 15,
  title: 'Quarterly Budget Review',
  start_time: '2030-03-04T11:00:00.000Z',
  end_time: '2030-03-04T12:00:00.000Z',
  organizer_id: 1,
  organizer: { name: 'Alice Martinez' },
  attendees: [{ user_id: 8, name: 'Hana Ito' }],
};
const readiness = {
  meeting_id: 15,
  status: 'not_ready',
  blocking: [
    { title: 'Complete the security sign-off for the release', reason: 'overdue' },
    { title: 'Q4 budget forecast', reason: 'missing' },
  ],
  at_risk: [],
};
const BUSY = '2030-03-10T11:00:00.000Z';

function fakeMonolith() {
  const writes = [];
  return {
    writes,
    async getMeeting(id) {
      if (id !== 15) throw new UpstreamError(404, 'MEETING_NOT_FOUND', 'Meeting not found');
      return meeting;
    },
    getReadiness: async () => readiness,
    getDependencies: async () => ({ upstream: [], downstream: [] }),
    listActionItems: async () => [{ id: 3, status: 'open' }],
    checkSlot: async ({ start }) => ({ conflict: new Date(start).toISOString() === BUSY }),
    createActionItem: async (...args) => writes.push(args),
  };
}

// A scripted model: each reply is either a list of tool calls or final text.
function scriptedLlm(replies) {
  const seen = [];
  let i = 0;
  return {
    mode: 'live',
    seen,
    async chat(messages) {
      seen.push(messages.map((m) => m.role));
      const reply = replies[Math.min(i, replies.length - 1)];
      i += 1;
      if (Array.isArray(reply)) {
        return {
          content: null,
          tool_calls: reply.map(([name, args], n) => ({
            id: `call_${i}_${n}`,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          })),
        };
      }
      return { content: typeof reply === 'string' ? reply : JSON.stringify(reply) };
    },
  };
}

async function post(app, body, token = 'Bearer test-token') {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/chains/meeting-prep`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: token } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

test('mock mode builds a briefing from real tool data and proposes a free slot', async () => {
  const monolith = fakeMonolith();
  const res = await post(createApp({ llm: createMockClient(), monolith }), { meeting_id: 15 });
  assert.equal(res.status, 200);
  const data = res.body.data;
  assert.equal(data.mode, 'mock');
  assert.equal(data.briefing.blockers.length, 2);
  assert.deepEqual(
    data.tool_calls.map((c) => c.name).slice(0, 4),
    ['get_meeting', 'get_readiness', 'get_dependencies', 'list_action_items']
  );
  assert.equal(data.reschedule_proposal.requires_confirmation, true);
  assert.equal(data.reschedule_proposal.confirm_with.method, 'PUT');
  assert.equal(monolith.writes.length, 0);
});

test('live: the model uses tools, then invented blockers and a busy slot are rejected', async () => {
  const llm = scriptedLlm([
    [['get_meeting', { meeting_id: 15 }], ['get_readiness', { meeting_id: 15 }]],
    [['check_slot', { start_time: BUSY, end_time: '2030-03-10T12:00:00.000Z' }]],
    {
      summary: 'The budget review is not ready.',
      blockers: [
        { title: 'Q4 budget forecast', reason: 'missing' },
        { title: 'Hire a finance lead', reason: 'open' },
      ],
      suggested_actions: ['Upload the Q4 budget forecast'],
      reschedule: { start_time: BUSY, end_time: '2030-03-10T12:00:00.000Z', reason: 'Forecast missing' },
    },
  ]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  const data = res.body.data;
  assert.equal(data.mode, 'live');
  assert.deepEqual(data.briefing.blockers.map((b) => b.title), ['Q4 budget forecast']);
  assert.equal(data.reschedule_proposal, null);
  assert.deepEqual(data.rejected.map((r) => r.reason), ['BLOCKER_NOT_IN_READINESS', 'SLOT_CONFLICT']);
  assert.deepEqual(data.tool_calls.map((c) => c.name), ['get_meeting', 'get_readiness', 'check_slot']);
  assert.ok(llm.seen[1].includes('tool'));
});

test('live: the answer can come through the final_answer tool', async () => {
  const llm = scriptedLlm([
    [['get_readiness', { meeting_id: 15 }]],
    [['final_answer', { summary: 'Not ready.', blockers: [{ title: 'Q4 budget forecast' }], suggested_actions: [], reschedule: null }]],
  ]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.briefing.summary, 'Not ready.');
  assert.deepEqual(res.body.data.briefing.blockers, [{ title: 'Q4 budget forecast', reason: 'missing' }]);
  assert.deepEqual(res.body.data.tool_calls.map((c) => c.name), ['get_readiness']);
});

test('live: a blocker written with a typographic hyphen still matches', async () => {
  const llm = scriptedLlm([
    { summary: 'x', blockers: [{ title: 'Complete the security sign\u2011off for the release' }] },
  ]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  assert.equal(res.body.data.rejected.length, 0);
  assert.equal(res.body.data.briefing.blockers[0].title, 'Complete the security sign-off for the release');
});

test('live: a free future slot becomes a proposal that still needs confirmation', async () => {
  const llm = scriptedLlm([
    {
      summary: 'Move the review until the forecast is ready.',
      blockers: [],
      suggested_actions: [],
      reschedule: { start_time: '2030-03-11T11:00:00Z', end_time: '2030-03-11T12:00:00Z', reason: 'Forecast missing' },
    },
  ]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  const proposal = res.body.data.reschedule_proposal;
  assert.equal(proposal.start_time, '2030-03-11T11:00:00.000Z');
  assert.deepEqual(proposal.confirm_with.body, {
    start_time: '2030-03-11T11:00:00.000Z',
    end_time: '2030-03-11T12:00:00.000Z',
  });
});

test('live: a proposed time in the past is rejected', async () => {
  const llm = scriptedLlm([
    { summary: 'x', reschedule: { start_time: '2020-01-01T10:00:00Z', end_time: '2020-01-01T11:00:00Z' } },
  ]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  assert.equal(res.body.data.rejected[0].reason, 'TIME_IN_PAST');
});

test('live: an unknown tool returns an error to the model and the loop continues', async () => {
  const llm = scriptedLlm([[['delete_meeting', { meeting_id: 15 }]], { summary: 'Done.' }]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.tool_calls[0].name, 'delete_meeting');
});

test('live: one non-JSON reply gets a second chance', async () => {
  const llm = scriptedLlm(['Here is your briefing, no JSON.', { summary: 'Ready.' }]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  assert.equal(res.body.data.briefing.summary, 'Ready.');
});

test('live: a model that never finishes returns 503', async () => {
  const llm = scriptedLlm([[['get_meeting', { meeting_id: 15 }]]]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'LLM_UNAVAILABLE');
});

test('request checks: token, question, unknown meeting', async () => {
  const app = () => createApp({ llm: createMockClient(), monolith: fakeMonolith() });
  assert.equal((await post(app(), { meeting_id: 15 }, null)).status, 401);
  assert.equal((await post(app(), { meeting_id: 15, question: '' })).status, 422);
  assert.equal((await post(app(), { meeting_id: 99 })).status, 404);
});

test('each tool call is logged as its own step', async () => {
  const llm = scriptedLlm([[['get_readiness', { meeting_id: 15 }]], { summary: 'Not ready.' }]);
  const res = await post(createApp({ llm, monolith: fakeMonolith() }), { meeting_id: 15 });
  const names = res.body.data.steps.map((s) => s.step);
  assert.ok(names.includes('tool.get_readiness'));
  assert.equal(names.filter((n) => n === 'llm.chat').length, 2);
});
