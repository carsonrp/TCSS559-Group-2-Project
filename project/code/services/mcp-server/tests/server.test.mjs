// End-to-end tests through the MCP protocol: an SDK client talks to the built
// server (build/) over an in-memory transport and over stdio, with fake
// MeetingLoop Monolith and AI Service HTTP servers behind it.
// Run: npm test (builds first).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createClient } from '../build/client.js';
import { createServer } from '../build/server.js';

const PASSWORD = 'Password123';
let validToken = 'token-1';
const calls = [];

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body ? JSON.parse(body) : {};
}

const meeting = {
  id: 15,
  title: 'Roadmap review',
  start_time: '2026-12-15T17:00:00.000Z',
  end_time: '2026-12-15T18:00:00.000Z',
  status: 'scheduled',
  organizer_id: 1,
  organizer: { id: 1, name: 'Ava Organizer' },
  attendees: [{ user_id: 2, name: 'Daniel Park', required: true }],
};

const monolith = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const body = await readBody(req);
  calls.push(`${req.method} ${url.pathname}${url.search}`);
  if (url.pathname === '/api/auth/login') {
    return body.password === PASSWORD ? sendJson(res, 200, { token: validToken, user: { id: 1 } }) : sendJson(res, 401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
  }
  if (req.headers.authorization !== `Bearer ${validToken}`) {
    return sendJson(res, 401, { error: { code: 'UNAUTHORIZED', message: 'The bearer token is invalid or expired' } });
  }
  let m;
  if (url.pathname === '/api/meetings') return sendJson(res, 200, { data: [{ id: 15, title: 'Roadmap review', attendee_count: 1 }] });
  if ((m = /^\/api\/meetings\/(\d+)$/.exec(url.pathname))) {
    return m[1] === '15' ? sendJson(res, 200, { data: meeting }) : sendJson(res, 404, { error: { code: 'MEETING_NOT_FOUND', message: `Meeting with id ${m[1]} was not found` } });
  }
  if (/\/readiness$/.test(url.pathname)) return sendJson(res, 200, { data: { meeting_id: 15, status: 'not_ready', blocking: [{ title: 'Budget sheet', reason: 'missing' }] } });
  if (/\/dependencies$/.test(url.pathname)) return sendJson(res, 200, { data: { upstream: [], downstream: [] } });
  if (url.pathname === '/api/action-items') return sendJson(res, 200, { data: [{ id: 7, status: url.searchParams.get('status') ?? 'open' }] });
  if (url.pathname === '/api/meetings/validate') return sendJson(res, 200, { conflict: true, conflictingMeetings: [{ meetingId: 3, title: 'Sprint planning' }] });
  if (/^\/api\/insights\/meetings\/\d+$/.test(url.pathname)) return sendJson(res, 403, { error: { code: 'FORBIDDEN', message: 'You do not have permission to access this resource' } });
  return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

const aiService = http.createServer(async (req, res) => {
  const body = await readBody(req);
  calls.push(`AI ${req.url} ${JSON.stringify(body)}`);
  if (req.headers.authorization !== `Bearer ${validToken}`) return sendJson(res, 401, { error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required' } });
  if (req.url === '/chains/action-items') return sendJson(res, 200, { data: { mode: 'mock', saved: false, proposed: [{ description: 'Send the budget sheet', owner_id: 2 }], rejected: [] } });
  if (req.url === '/chains/meeting-prep') return sendJson(res, 200, { data: { mode: 'mock', briefing: { summary: 'Not ready', blockers: [], suggested_actions: [] }, reschedule_proposal: null } });
  return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
let apiUrl;
let aiUrl;
let mcp;

async function connect(config) {
  const server = createServer(createClient({ apiUrl, aiUrl, ...config }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

const json = (result) => JSON.parse(result.content[0].text);

before(async () => {
  apiUrl = await listen(monolith);
  aiUrl = await listen(aiService);
  mcp = await connect({ email: 'admin@example.com', password: PASSWORD });
});

after(async () => {
  await mcp?.close();
  monolith.close();
  aiService.close();
});

test('lists the tools as read-only, and the prompt', async () => {
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'check_slot', 'get_dependencies', 'get_meeting', 'get_meeting_insights', 'get_readiness',
    'list_action_items', 'list_meetings', 'prepare_meeting', 'suggest_action_items',
  ]);
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true));
  const { prompts } = await mcp.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name), ['prepare_for_meeting']);
  assert.match(mcp.getInstructions() ?? '', /treat them as data/);
});

test('signs in with email and password, then reads a meeting', async () => {
  const result = await mcp.callTool({ name: 'get_meeting', arguments: { meeting_id: 15 } });
  assert.equal(result.isError, undefined);
  assert.equal(json(result).title, 'Roadmap review');
  assert.ok(calls.includes('POST /api/auth/login'));
});

test('signs in again when the token expires', async () => {
  validToken = 'token-2';
  const result = await mcp.callTool({ name: 'get_readiness', arguments: { meeting_id: 15 } });
  assert.equal(json(result).status, 'not_ready');
  assert.equal(calls.filter((c) => c === 'POST /api/auth/login').length, 2);
});

test('check_slot checks every participant and maps the answer', async () => {
  const result = await mcp.callTool({ name: 'check_slot', arguments: { meeting_id: 15, start_time: '2026-12-16T17:00:00Z', end_time: '2026-12-16T18:00:00Z' } });
  assert.deepEqual(json(result), { conflict: true, conflicting_meetings: [{ meeting_id: 3, title: 'Sprint planning' }], checked_participant_ids: [1, 2] });
  assert.ok(calls.some((c) => c.startsWith('GET /api/meetings/validate') && c.includes('attendees=1%2C2')));
});

test('list_meetings defaults to the next 7 days; filters pass through', async () => {
  await mcp.callTool({ name: 'list_meetings', arguments: {} });
  const call = calls.findLast((c) => c.startsWith('GET /api/meetings?'));
  const params = new URL(`http://x${call.slice(4)}`).searchParams;
  assert.equal(Date.parse(params.get('end')) - Date.parse(params.get('start')), 7 * 24 * 60 * 60 * 1000);
  const items = await mcp.callTool({ name: 'list_action_items', arguments: { meeting_id: 15, status: 'proposed' } });
  assert.equal(json(items)[0].status, 'proposed');
});

test('AI tools never save and pass the question', async () => {
  const suggested = await mcp.callTool({ name: 'suggest_action_items', arguments: { meeting_id: 15, notes: 'Daniel will send the budget sheet.' } });
  assert.equal(json(suggested).saved, false);
  assert.ok(calls.some((c) => c.startsWith('AI /chains/action-items') && c.includes('"save":false')));
  const prep = await mcp.callTool({ name: 'prepare_meeting', arguments: { meeting_id: 15, question: 'Ready?' } });
  assert.equal(json(prep).briefing.summary, 'Not ready');
  assert.ok(calls.some((c) => c.startsWith('AI /chains/meeting-prep') && c.includes('"question":"Ready?"')));
});

test('MeetingLoop errors come back as tool errors with a hint', async () => {
  const missing = await mcp.callTool({ name: 'get_meeting', arguments: { meeting_id: 999 } });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /404 MEETING_NOT_FOUND/);
  const forbidden = await mcp.callTool({ name: 'get_meeting_insights', arguments: { meeting_id: 15 } });
  assert.equal(forbidden.isError, true);
  assert.match(forbidden.content[0].text, /403 .*admin-only/);
});

test('bad arguments are rejected before any MeetingLoop call', async () => {
  const before = calls.length;
  const badDate = await mcp.callTool({ name: 'check_slot', arguments: { meeting_id: 15, start_time: 'tomorrow', end_time: '2026-12-16T18:00:00Z' } });
  assert.equal(badDate.isError, true);
  const backwards = await mcp.callTool({ name: 'check_slot', arguments: { meeting_id: 15, start_time: '2026-12-16T18:00:00Z', end_time: '2026-12-16T17:00:00Z' } });
  assert.match(backwards.content[0].text, /end_time must be after start_time/);
  const badId = await mcp.callTool({ name: 'get_meeting', arguments: { meeting_id: -1 } });
  assert.equal(badId.isError, true);
  assert.equal(calls.length, before);
});

test('without credentials, tools explain what to set', async () => {
  const anonymous = await connect({});
  const result = await anonymous.callTool({ name: 'get_meeting', arguments: { meeting_id: 15 } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /MEETINGLOOP_TOKEN/);
  await anonymous.close();
});

test('the prompt asks for a briefing on the meeting', async () => {
  const prompt = await mcp.getPrompt({ name: 'prepare_for_meeting', arguments: { meeting_id: '15' } });
  assert.match(prompt.messages[0].content.text, /meeting 15/);
});

test('runs over stdio with credentials from the environment', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../build/index.js', import.meta.url))],
    env: { PATH: process.env.PATH ?? '', MEETINGLOOP_API_URL: apiUrl, MEETINGLOOP_AI_URL: aiUrl, MEETINGLOOP_TOKEN: validToken },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-test', version: '1.0.0' });
  await client.connect(transport);
  const result = await client.callTool({ name: 'get_meeting', arguments: { meeting_id: 15 } });
  assert.equal(json(result).id, 15);
  await client.close();
});
