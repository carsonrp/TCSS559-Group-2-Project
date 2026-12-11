import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { execute, parse, specifiedRules, validate } from 'graphql';
import { createContext, schema } from '../src/schema.js';
import { depthLimit } from '../src/depthLimit.js';
import { verifyJwt } from '../src/auth.js';

const SECRET = 'test-secret';

function token(claims, secret = SECRET) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ alg: 'HS256', typ: 'JWT' });
  const body = enc(claims);
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `Bearer ${head}.${body}.${sig}`;
}

function run(source, authorization, variableValues) {
  const document = parse(source);
  const errors = validate(schema, document, [...specifiedRules, depthLimit(7)]);
  if (errors.length) return { errors };
  return execute({ schema, document, contextValue: createContext(authorization), variableValues });
}

const CREATE = `mutation($input: CreateActionItemInput!) {
  createActionItem(meeting_id: 11, input: $input) { id description status origin }
}`;

let calls;
const realFetch = globalThis.fetch;
beforeEach(() => {
  process.env.JWT_SECRET = SECRET;
  delete process.env.MUTATION_ROLES;
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ data: { id: 9, description: 'Send summary', status: 'open', origin: 'manual' } }), { status: 201 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

test('verifyJwt accepts a valid token and rejects a bad signature or an expired one', () => {
  assert.equal(verifyJwt(token({ sub: '1', role: 'admin' }), SECRET).role, 'admin');
  assert.equal(verifyJwt(token({ role: 'admin' }, 'other'), SECRET), null);
  assert.equal(verifyJwt(token({ role: 'admin', exp: 1 }), SECRET), null);
  assert.equal(verifyJwt(undefined, SECRET), null);
});

test('createActionItem calls POST /api/meetings/:id/action-items with only the given fields', async () => {
  const result = await run(CREATE, token({ sub: '1', role: 'user' }), { input: { description: 'Send summary', owner_id: 2 } });
  assert.equal(result.errors, undefined);
  assert.equal(result.data.createActionItem.id, 9);
  assert.equal(calls[0].method, 'POST');
  assert.match(calls[0].url, /\/api\/meetings\/11\/action-items$/);
  assert.deepEqual(calls[0].body, { description: 'Send summary', owner_id: 2 });
});

test('mutations need a valid token', async () => {
  const result = await run(CREATE, undefined, { input: { description: 'x' } });
  assert.equal(result.errors[0].extensions.code, 'UNAUTHENTICATED');
  assert.equal(calls.length, 0);
});

test('mutations refuse roles outside MUTATION_ROLES', async () => {
  const result = await run(CREATE, token({ sub: '3', role: 'viewer' }), { input: { description: 'x' } });
  assert.equal(result.errors[0].extensions.code, 'FORBIDDEN');
  assert.equal(calls.length, 0);
});

test('updateActionItem sends a PATCH and needs at least one field', async () => {
  const auth = token({ sub: '1', role: 'admin' });
  const ok = await run('mutation { updateActionItem(id: 9, input: { status: done }) { id } }', auth);
  assert.equal(ok.errors, undefined);
  assert.equal(calls[0].method, 'PATCH');
  assert.deepEqual(calls[0].body, { status: 'done' });
  const empty = await run('mutation { updateActionItem(id: 9, input: {}) { id } }', auth);
  assert.equal(empty.errors[0].extensions.code, 'BAD_USER_INPUT');
});

test('Monolith errors pass through with their code', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'OWNER_NOT_PARTICIPANT', message: 'Owner is not a participant' } }), { status: 422 });
  const result = await run(CREATE, token({ sub: '1', role: 'admin' }), { input: { description: 'x', owner_id: 3 } });
  assert.equal(result.errors[0].extensions.code, 'OWNER_NOT_PARTICIPANT');
  assert.equal(result.errors[0].extensions.status, 422);
});

test('the depth limit rejects deep queries and allows normal ones', () => {
  const deep = `{ meeting(id: 1) { action_items { source_meeting { action_items { source_meeting { action_items { source_meeting { id } } } } } } } }`;
  const errors = validate(schema, parse(deep), [depthLimit(7)]);
  assert.equal(errors[0].extensions.code, 'DEPTH_LIMIT_EXCEEDED');
  const normal = `{ meeting(id: 1) { title action_items { owner { name } } } }`;
  assert.equal(validate(schema, parse(normal), [depthLimit(7)]).length, 0);
});
