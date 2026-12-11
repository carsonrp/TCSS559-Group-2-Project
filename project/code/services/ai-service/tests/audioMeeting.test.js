import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { checkDraft, mockDraft, zonedToUtc } from '../src/chains/meetingDraft.js';
import { createMockClient } from '../src/llm/client.js';
import { createLiveSttClient, createMockSttClient, createSttClient, MOCK_TRANSCRIPT, MOCK_TRANSCRIPTS, pickMockTranscript, spokenSeconds, sttUrlFrom } from '../src/stt/client.js';
import { UpstreamError } from '../src/tools/monolith.js';

const TZ = 'America/Los_Angeles';
// Thursday 2026-12-10, 15:00 in Los Angeles (PST, UTC-8).
const NOW = new Date('2026-12-10T23:00:00.000Z');
const users = [
  { id: 1, name: 'Alice Chen', role: 'Manager', team: 'Platform' },
  { id: 2, name: 'Daniel Park', role: 'Engineer', team: 'Platform' },
  { id: 4, name: 'Marcus Lee', role: 'Designer', team: 'Design' },
];

function fakeMonolith({ conflict = false, tokenOk = true } = {}) {
  const calls = [];
  return {
    calls,
    async listUsers() {
      calls.push('listUsers');
      return users;
    },
    async checkSlot(args) {
      calls.push(['checkSlot', args]);
      return conflict ? { conflict: true, conflictingMeetings: [{ meetingId: 9, title: 'Sprint planning' }] } : { conflict: false, conflictingMeetings: [] };
    },
    async verifyToken() {
      calls.push('verifyToken');
      if (!tokenOk) throw new UpstreamError(401, 'UNAUTHORIZED', 'The bearer token is invalid or expired');
      return [];
    },
  };
}

async function request(app, path, { body, contentType = 'application/json', token = 'Bearer test-token' } = {}) {
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST',
      headers: { ...(contentType ? { 'content-type': contentType } : {}), ...(token ? { authorization: token } : {}) },
      body: contentType === 'application/json' && typeof body !== 'string' ? JSON.stringify(body) : body,
    });
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

// ---- Time handling ----

test('zonedToUtc converts wall-clock time, including across daylight saving', () => {
  assert.equal(zonedToUtc({ year: 2026, month: 12, day: 11, hour: 10, minute: 0 }, TZ).toISOString(), '2026-12-11T18:00:00.000Z');
  assert.equal(zonedToUtc({ year: 2026, month: 7, day: 1, hour: 10, minute: 0 }, TZ).toISOString(), '2026-07-01T17:00:00.000Z');
  assert.equal(zonedToUtc({ year: 2026, month: 12, day: 11, hour: 10, minute: 0 }, 'UTC').toISOString(), '2026-12-11T10:00:00.000Z');
});

// ---- Mock draft ----

test('mock draft: tomorrow 10 am for 45 minutes with named users', () => {
  const out = mockDraft(MOCK_TRANSCRIPT, users, NOW, TZ);
  assert.equal(out.title, 'Roadmap planning meeting');
  assert.equal(out.start_time, '2026-12-11T18:00:00.000Z');
  assert.equal(out.duration_minutes, 45);
  assert.deepEqual(out.attendees.map((a) => a.user_id), [2, 4]);
});

test('mock draft: weekdays, month names, 24h times and half an hour', () => {
  assert.equal(mockDraft('Sync with Alice on Monday at 2:30 pm', users, NOW, TZ).start_time, '2026-12-14T22:30:00.000Z');
  assert.equal(mockDraft('Review on December 15 at 14:00 for half an hour', users, NOW, TZ).start_time, '2026-12-15T22:00:00.000Z');
  assert.equal(mockDraft('Review on December 15 at 14:00 for half an hour', users, NOW, TZ).duration_minutes, 30);
  // "on Thursday" said on a Thursday means next week; "at 9 am" already passed today means tomorrow.
  assert.equal(mockDraft('Call on Thursday at 9 am', users, NOW, TZ).start_time, '2026-12-17T17:00:00.000Z');
  assert.equal(mockDraft('Quick call at 9 am', users, NOW, TZ).start_time, '2026-12-11T17:00:00.000Z');
  const dayOnly = mockDraft('Planning session tomorrow', users, NOW, TZ);
  assert.equal(dayOnly.start_time, '2026-12-11T18:00:00.000Z');
  assert.equal(dayOnly._time_defaulted, true);
  assert.equal(mockDraft('We should talk sometime', users, NOW, TZ).start_time, null);
});

// ---- Checks ----

test('checkDraft keeps valid fields and fills defaults with warnings', () => {
  const { draft, warnings } = checkDraft(
    { title: 'Kickoff', start_time: '2026-12-11T18:00:00.000Z', organizer_id: 1, attendees: [{ user_id: 2 }, { user_id: 4, required: false }] },
    { users, now: NOW }
  );
  assert.equal(draft.end_time, '2026-12-11T19:00:00.000Z');
  assert.deepEqual(draft.attendees, [
    { user_id: 2, name: 'Daniel Park', required: true },
    { user_id: 4, name: 'Marcus Lee', required: false },
  ]);
  assert.deepEqual(warnings.map((w) => w.code), ['DURATION_DEFAULTED']);
});

test('checkDraft rejects invented people and bad times', () => {
  const { draft, rejected, warnings } = checkDraft(
    { title: '', start_time: 'next tuesday', organizer_id: 99, attendees: [{ user_id: 42 }, { user_id: 2 }, { user_id: 2 }], unmatched_people: ['Zoe'] },
    { users, now: NOW }
  );
  assert.equal(draft.title, 'New meeting');
  assert.equal(draft.start_time, null);
  assert.equal(draft.organizer_id, null);
  assert.deepEqual(draft.attendees.map((a) => a.user_id), [2]);
  assert.deepEqual(rejected.map((r) => r.reason).sort(), ['ATTENDEE_NOT_A_USER', 'INVALID_TIME', 'ORGANIZER_NOT_A_USER']);
  assert.ok(['TITLE_DEFAULTED', 'START_TIME_MISSING', 'ORGANIZER_MISSING', 'PEOPLE_NOT_FOUND'].every((c) => warnings.some((w) => w.code === c)));
});

test('checkDraft warns about a start in the past and caps the length', () => {
  const { draft, warnings } = checkDraft(
    { title: 'Retro', start_time: '2026-12-09T18:00:00.000Z', end_time: '2026-12-10T18:00:00.000Z', organizer_id: 1, attendees: [{ user_id: 2 }] },
    { users, now: NOW }
  );
  assert.equal(draft.end_time, '2026-12-10T02:00:00.000Z');
  assert.deepEqual(warnings.map((w) => w.code).sort(), ['DURATION_CAPPED', 'TIME_IN_PAST']);
});

// ---- POST /chains/meeting-draft ----

test('meeting-draft (mock): a draft from text, with a conflict warning, nothing created', async () => {
  const monolith = fakeMonolith({ conflict: true });
  const res = await request(createApp({ llm: createMockClient(), monolith }), '/chains/meeting-draft', {
    body: { text: MOCK_TRANSCRIPT, time_zone: TZ },
  });
  assert.equal(res.status, 200);
  const data = res.body.data;
  assert.equal(data.mode, 'mock');
  assert.equal(data.draft.title, 'Roadmap planning meeting');
  assert.equal(data.draft.end_time.slice(11, 16), '18:45');
  assert.deepEqual(data.conflicts, [{ meeting_id: 9, title: 'Sprint planning' }]);
  assert.ok(data.warnings.some((w) => w.code === 'SCHEDULING_CONFLICT'));
  assert.ok(data.steps.some((s) => s.step === 'monolith.listUsers'));
  assert.deepEqual(monolith.calls.find((c) => c[0] === 'checkSlot')[1].attendeeIds, [2, 4]);
});

test('meeting-draft (live): ids the model invents are rejected', async () => {
  const llm = { mode: 'live', completeJson: async () => ({ title: 'Design review', start_time: '2026-12-14T10:00:00-08:00', duration_minutes: 30, organizer_id: 1, attendees: [{ user_id: 4 }, { user_id: 77 }] }) };
  const res = await request(createApp({ llm, monolith: fakeMonolith() }), '/chains/meeting-draft', { body: { text: 'Design review Monday 10am with Marcus and Kim' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.draft.start_time, '2026-12-14T18:00:00.000Z');
  assert.equal(res.body.data.draft.end_time, '2026-12-14T18:30:00.000Z');
  assert.deepEqual(res.body.data.draft.attendees.map((a) => a.user_id), [4]);
  assert.deepEqual(res.body.data.rejected.map((r) => r.reason), ['ATTENDEE_NOT_A_USER']);
  assert.equal(res.body.data.time_zone, 'UTC');
});

test('meeting-draft request checks', async () => {
  const app = createApp({ llm: createMockClient(), monolith: fakeMonolith() });
  assert.equal((await request(app, '/chains/meeting-draft', { body: { text: 'x' }, token: null })).status, 401);
  assert.equal((await request(app, '/chains/meeting-draft', { body: { text: '  ' } })).status, 422);
  assert.equal((await request(app, '/chains/meeting-draft', { body: { text: 'x', time_zone: 5 } })).status, 422);
});

// ---- POST /transcribe ----

const audio = Buffer.from('fake audio bytes');

test('transcribe (mock): signed-in caller gets text', async () => {
  const monolith = fakeMonolith();
  const res = await request(createApp({ llm: createMockClient(), monolith }), '/transcribe', { body: audio, contentType: 'audio/webm;codecs=opus' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.mode, 'mock');
  assert.equal(res.body.data.text, pickMockTranscript(audio));
  assert.equal(res.body.data.language, 'english');
  assert.equal(res.body.data.duration_seconds, spokenSeconds(res.body.data.text));
  assert.ok(monolith.calls.includes('verifyToken'));
  assert.ok(res.body.data.steps.some((s) => s.step === 'stt.mock' && s.audio_bytes === audio.length));
});

test('transcribe: the token is checked with the Monolith before any transcription', async () => {
  let called = false;
  const stt = { mode: 'live', transcribe: async () => { called = true; return { text: 'x' }; } };
  const res = await request(createApp({ llm: createMockClient(), monolith: fakeMonolith({ tokenOk: false }), stt }), '/transcribe', { body: audio, contentType: 'audio/webm' });
  assert.equal(res.status, 401);
  assert.equal(called, false);
});

test('transcribe request checks: type, empty, size, language', async () => {
  const app = createApp({ llm: createMockClient(), monolith: fakeMonolith() });
  assert.equal((await request(app, '/transcribe', { body: audio, contentType: 'text/plain' })).status, 415);
  assert.equal((await request(app, '/transcribe', { body: Buffer.alloc(0), contentType: 'audio/wav' })).status, 422);
  assert.equal((await request(app, '/transcribe?language=english', { body: audio, contentType: 'audio/wav' })).status, 422);
  const tooBig = await request(app, '/transcribe', { body: Buffer.alloc(25 * 1024 * 1024 + 1), contentType: 'audio/wav' });
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.body.error.code, 'AUDIO_TOO_LARGE');
});

test('live speech-to-text: sends a Whisper form, retries a server error, then 503', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, form: init.body, auth: init.headers.authorization });
    return seen.length === 1
      ? new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 500 })
      : new Response(JSON.stringify({ text: ' Hello team. ', language: 'english', duration: 3.21 }), { status: 200 });
  };
  const stt = createLiveSttClient({ url: 'https://stt.example/audio/transcriptions', key: 'k', model: 'whisper-large-v3-turbo', fetchImpl });
  const out = await stt.transcribe({ audio, contentType: 'audio/mp4', language: 'en' });
  assert.deepEqual(out, { text: 'Hello team.', language: 'english', duration_seconds: 3.2 });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].auth, 'Bearer k');
  assert.equal(seen[1].form.get('model'), 'whisper-large-v3-turbo');
  assert.equal(seen[1].form.get('file').name, 'audio.m4a');
  assert.equal(seen[1].form.get('language'), 'en');

  const failing = createLiveSttClient({ url: 'u', key: 'bad', model: 'm', fetchImpl: async () => new Response('{}', { status: 401 }) });
  const res = await request(createApp({ llm: createMockClient(), monolith: fakeMonolith(), stt: failing }), '/transcribe', { body: audio, contentType: 'audio/wav' });
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'STT_UNAVAILABLE');
});

test('speech-to-text settings: URL derived from LLM_API_URL, mock without a key', () => {
  assert.equal(sttUrlFrom({ LLM_API_URL: 'https://api.groq.com/openai/v1/chat/completions\r' }), 'https://api.groq.com/openai/v1/audio/transcriptions');
  assert.equal(sttUrlFrom({ STT_API_URL: 'https://x/stt', LLM_API_URL: 'https://y/chat/completions' }), 'https://x/stt');
  assert.equal(createSttClient({ LLM_API_URL: 'https://api.groq.com/openai/v1/chat/completions', LLM_API_KEY: 'k' }).mode, 'live');
  assert.equal(createSttClient({ LLM_API_URL: 'https://api.groq.com/openai/v1/chat/completions' }).mode, 'mock');
  assert.equal(createSttClient({ LLM_API_URL: 'https://api.groq.com/openai/v1/chat/completions', LLM_API_KEY: 'k', AI_MOCK: 'true' }).mode, 'mock');
});

// ---- Mock transcription ----

const seedUsers = ['Alice Martinez', 'Daniel Lee', 'Priya Nair', 'Marcus Green', 'Sofia Patel', 'Chris Thompson', 'Nina Gomez', 'Omar Hassan', 'Rachel Kim', 'Ethan Walsh']
  .map((name, i) => ({ id: i + 1, name }));

test('mock transcription: same recording, same transcript; different recordings vary', async () => {
  const stt = createMockSttClient();
  const a = await stt.transcribe({ audio: Buffer.from('recording A') });
  assert.deepEqual(await stt.transcribe({ audio: Buffer.from('recording A') }), a);
  const texts = new Set();
  for (let i = 0; i < 40; i += 1) texts.add((await stt.transcribe({ audio: Buffer.from(`recording ${i}`) })).text);
  assert.ok(texts.size >= 4, `only ${texts.size} different transcripts`);
  assert.ok([...texts].every((t) => MOCK_TRANSCRIPTS.includes(t)));
  assert.equal((await stt.transcribe({ audio: Buffer.from('x'), language: 'en' })).language, 'en');
});

test('mock transcription: a realistic length, and the configured delay', async () => {
  assert.equal(spokenSeconds('one two three four five'), 2.8); // 5 words at 2.5 per second + 0.8 s
  const stt = createSttClient({ AI_MOCK: 'true', STT_MOCK_DELAY_MS: '120' });
  const started = Date.now();
  await stt.transcribe({ audio: Buffer.from('x') });
  assert.ok(Date.now() - started >= 100);
});

test('every canned transcript becomes a usable draft for the seeded users', () => {
  for (const text of MOCK_TRANSCRIPTS) {
    const { draft } = checkDraft(mockDraft(text, seedUsers, NOW, TZ), { users: seedUsers, now: NOW });
    assert.ok(draft.title && draft.title !== 'New meeting' && draft.title.length < 60, `title for: ${text}`);
    assert.ok(draft.attendees.length >= 2, `attendees for: ${text}`);
  }
  const speaker = checkDraft(mockDraft(MOCK_TRANSCRIPTS[3], seedUsers, NOW, TZ), { users: seedUsers, now: NOW }).draft;
  assert.equal(speaker.organizer_name, 'Sofia Patel');
  assert.ok(!speaker.attendees.some((a) => a.user_id === speaker.organizer_id));
  assert.equal((new Date(speaker.end_time) - new Date(speaker.start_time)) / 60000, 90);
});
