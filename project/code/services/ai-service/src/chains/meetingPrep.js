import { LlmUnavailableError, parseJson } from '../llm/client.js';
import { UpstreamError } from '../tools/monolith.js';
import { isIsoDate, normalizeText } from '../validate.js';
import { toolCalls } from '../aiMetrics.js';
import { participantsOf } from './actionItems.js';

const MAX_ROUNDS = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

function tool(name, description, properties, required) {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } };
}

const meetingIdParam = { meeting_id: { type: 'integer', description: 'Meeting id' } };

// Every tool only reads. The assistant can propose a new time but has no tool
// that changes a meeting; the user confirms any change in the app.
export const TOOLS = [
  tool('get_meeting', 'Meeting details: title, time, status, organizer and attendees', meetingIdParam, ['meeting_id']),
  tool('get_readiness', 'Prerequisites of a meeting and which are blocking, at risk or complete', meetingIdParam, ['meeting_id']),
  tool('get_dependencies', 'Upstream meetings this meeting depends on and downstream meetings that depend on it', meetingIdParam, ['meeting_id']),
  tool('list_action_items', 'Action items created in a meeting, with owner, status and due date', meetingIdParam, ['meeting_id']),
  tool(
    'check_slot',
    'Checks whether a new time conflicts with the calendars of the participants of the meeting being prepared',
    {
      start_time: { type: 'string', description: 'ISO 8601 start' },
      end_time: { type: 'string', description: 'ISO 8601 end' },
    },
    ['start_time', 'end_time']
  ),
];

// The model hands back its answer by calling this tool. Some models (gpt-oss)
// otherwise try to call a tool named "json", which the provider rejects.
const FINAL_ANSWER = tool(
  'final_answer',
  'Give the final briefing to the user. Call this once, after looking up what you need.',
  {
    summary: { type: 'string' },
    blockers: {
      type: 'array',
      items: { type: 'object', properties: { title: { type: 'string' }, reason: { type: 'string' } }, required: ['title'] },
    },
    suggested_actions: { type: 'array', items: { type: 'string' } },
    reschedule: {
      type: 'object',
      description: 'Only when proposing a new time; leave out otherwise',
      properties: { start_time: { type: 'string' }, end_time: { type: 'string' }, reason: { type: 'string' } },
    },
  },
  ['summary', 'blockers', 'suggested_actions']
);

function slotKey(start, end) {
  return `${new Date(start).toISOString()}|${new Date(end).toISOString()}`;
}

function createToolRunner({ monolith, token, participants, trace }) {
  const calls = [];
  const checkedSlots = new Map();

  async function checkSlot(start, end) {
    const key = slotKey(start, end);
    if (!checkedSlots.has(key)) {
      const result = await monolith.checkSlot({ start, end, attendeeIds: participants.map((p) => p.id) }, token);
      checkedSlots.set(key, result);
    }
    return checkedSlots.get(key);
  }

  const handlers = {
    get_meeting: ({ meeting_id }) => monolith.getMeeting(meeting_id, token),
    get_readiness: ({ meeting_id }) => monolith.getReadiness(meeting_id, token),
    get_dependencies: ({ meeting_id }) => monolith.getDependencies(meeting_id, token),
    list_action_items: ({ meeting_id }) => monolith.listActionItems(meeting_id, token),
    check_slot: ({ start_time, end_time }) => {
      if (!isIsoDate(start_time) || !isIsoDate(end_time) || new Date(end_time) <= new Date(start_time)) {
        return { error: 'start_time and end_time must be ISO 8601 with end after start' };
      }
      return checkSlot(start_time, end_time);
    },
  };

  async function execute(name, args) {
    const handler = handlers[name];
    if (!handler) {
      return { error: `Unknown tool ${name}` };
    }
    if (name !== 'check_slot' && !(Number.isInteger(args?.meeting_id) && args.meeting_id > 0)) {
      return { error: 'meeting_id must be a positive integer' };
    }
    try {
      return await handler(args);
    } catch (error) {
      if (error instanceof UpstreamError && error.status < 500) {
        return { error: error.code };
      }
      throw error;
    }
  }

  async function run(name, args) {
    calls.push({ name, arguments: args });
    const tool = handlers[name] ? name : 'unknown';
    const call = () => execute(name, args);
    try {
      const result = trace ? await trace.step(`tool.${tool}`, call) : await call();
      toolCalls.inc({ tool, result: result?.error ? 'error' : 'ok' });
      return result;
    } catch (error) {
      toolCalls.inc({ tool, result: 'error' });
      throw error;
    }
  }

  return { run, calls, checkSlot };
}

function buildMessages(meetingId, question, now) {
  const system = [
    'You prepare a user for an upcoming meeting in MeetingLoop.',
    'Use the tools to look up the meeting, its readiness, its dependencies and its action items before answering.',
    'Only state facts that the tools returned.',
    'If required prerequisites block the meeting and cannot be finished in time, you may propose a new time.',
    'Check any proposed time with check_slot first. You never change the meeting yourself; the user confirms any change.',
    'When you are done, call final_answer with the summary, blockers, suggested actions,',
    'and reschedule (null, or start_time and end_time in ISO 8601 with a reason).'
  ].join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: `Meeting id: ${meetingId}\nCurrent time: ${now.toISOString()}\nRequest: ${question}` },
  ];
}

async function runModel({ llm, tools, meetingId, question, now }) {
  const messages = buildMessages(meetingId, question, now);
  let askedForJson = false;

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const message = await llm.chat(messages, [...TOOLS, FINAL_ANSWER]);
    const final = message.tool_calls?.find((call) => call.function?.name === 'final_answer');
    if (final) {
      try {
        return JSON.parse(final.function.arguments || '{}');
      } catch {
        throw new LlmUnavailableError('final_answer arguments are not valid JSON');
      }
    }
    if (message.tool_calls?.length) {
      messages.push({ role: 'assistant', content: message.content ?? null, tool_calls: message.tool_calls });
      for (const call of message.tool_calls) {
        let args;
        try {
          args = JSON.parse(call.function?.arguments || '{}');
        } catch {
          args = null;
        }
        const result = args ? await tools.run(call.function?.name, args) : { error: 'Arguments are not valid JSON' };
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result ?? null) });
      }
      continue;
    }
    try {
      return parseJson(message.content);
    } catch {
      if (askedForJson) break;
      askedForJson = true;
      messages.push({ role: 'assistant', content: message.content ?? '' });
      messages.push({ role: 'user', content: 'Call final_answer with your briefing.' });
    }
  }
  throw new LlmUnavailableError('The assistant did not finish with a valid answer');
}

function isWeekend(date) {
  return date.getUTCDay() === 0 || date.getUTCDay() === 6;
}

// Mock mode replaces the model's decisions with a fixed plan. The tools still
// call the real monolith, so the briefing reflects real data.
async function runMockPlan({ tools, meetingId, now }) {
  const meeting = await tools.run('get_meeting', { meeting_id: meetingId });
  const readiness = await tools.run('get_readiness', { meeting_id: meetingId });
  const dependencies = await tools.run('get_dependencies', { meeting_id: meetingId });
  const items = await tools.run('list_action_items', { meeting_id: meetingId });

  const blockers = (readiness.blocking ?? []).map((b) => ({ title: b.title, reason: b.reason }));
  const openItems = (Array.isArray(items) ? items : []).filter((i) => ['open', 'proposed'].includes(i.status));
  let reschedule = null;

  if (blockers.length > 0) {
    const start = new Date(meeting.start_time);
    const duration = new Date(meeting.end_time) - start;
    const base = new Date(Math.max(now.getTime(), start.getTime()));
    let candidate = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + 1, start.getUTCHours(), start.getUTCMinutes()));
    for (let tries = 0; tries < 7 && !reschedule; tries += 1, candidate = new Date(candidate.getTime() + DAY_MS)) {
      if (isWeekend(candidate)) continue;
      const end = new Date(candidate.getTime() + duration);
      const result = await tools.run('check_slot', { start_time: candidate.toISOString(), end_time: end.toISOString() });
      if (result?.conflict === false) {
        reschedule = {
          start_time: candidate.toISOString(),
          end_time: end.toISOString(),
          reason: `${blockers.length} required prerequisite(s) are not done`,
        };
      }
    }
  }

  const upstream = dependencies?.upstream?.length ?? 0;
  const downstream = dependencies?.downstream?.length ?? 0;
  return {
    summary: `${meeting.title} on ${String(meeting.start_time).slice(0, 10)}: readiness is ${readiness.status}, `
      + `${blockers.length} blocking prerequisite(s), ${upstream} upstream and ${downstream} downstream meeting(s), `
      + `${openItems.length} open action item(s).`,
    blockers,
    suggested_actions: blockers.length
      ? blockers.map((b) => `Resolve "${b.title}" (${b.reason})`)
      : ['No blocking prerequisites; no action needed before the meeting'],
    reschedule,
  };
}

// Checks the final answer against the monolith: blockers must be real
// prerequisites, and a proposed time must be valid, in the future and free.
async function checkAnswer(answer, { readiness, tools, meetingId, now }) {
  if (!answer || typeof answer !== 'object' || typeof answer.summary !== 'string' || !answer.summary.trim()) {
    throw new LlmUnavailableError('The assistant answer has no summary');
  }
  const rejected = [];
  const known = new Map(
    [...(readiness.blocking ?? []), ...(readiness.at_risk ?? [])].map((p) => [normalizeText(p.title), p])
  );

  const blockers = [];
  for (const blocker of Array.isArray(answer.blockers) ? answer.blockers : []) {
    const match = known.get(normalizeText(blocker?.title ?? ''));
    if (match) {
      blockers.push({ title: match.title, reason: match.reason ?? blocker.reason ?? null });
    } else {
      rejected.push({ item: blocker, reason: 'BLOCKER_NOT_IN_READINESS' });
    }
  }

  const suggestedActions = (Array.isArray(answer.suggested_actions) ? answer.suggested_actions : [])
    .filter((a) => typeof a === 'string' && a.trim())
    .slice(0, 10);

  let proposal = null;
  const r = answer.reschedule;
  if (r) {
    let reason = null;
    if (!isIsoDate(r.start_time) || !isIsoDate(r.end_time) || new Date(r.end_time) <= new Date(r.start_time)) {
      reason = 'INVALID_TIME';
    } else if (new Date(r.start_time) <= now) {
      reason = 'TIME_IN_PAST';
    } else if ((await tools.checkSlot(r.start_time, r.end_time))?.conflict !== false) {
      reason = 'SLOT_CONFLICT';
    }
    if (reason) {
      rejected.push({ item: r, reason });
    } else {
      const startTime = new Date(r.start_time).toISOString();
      const endTime = new Date(r.end_time).toISOString();
      proposal = {
        start_time: startTime,
        end_time: endTime,
        reason: typeof r.reason === 'string' ? r.reason : null,
        requires_confirmation: true,
        confirm_with: {
          method: 'PUT',
          path: `/api/meetings/${meetingId}`,
          body: { start_time: startTime, end_time: endTime },
        },
      };
    }
  }

  return {
    briefing: { summary: answer.summary.trim(), blockers, suggested_actions: suggestedActions },
    reschedule_proposal: proposal,
    rejected,
  };
}

export async function runMeetingPrepChain({ meetingId, question, token, now = new Date() }, { llm, monolith, trace }) {
  const meeting = await monolith.getMeeting(meetingId, token);
  const readiness = await monolith.getReadiness(meetingId, token);
  const tools = createToolRunner({ monolith, token, participants: participantsOf(meeting), trace });

  const answer = llm.mode === 'mock'
    ? await runMockPlan({ tools, meetingId, now })
    : await runModel({ llm, tools, meetingId, question, now });

  const checked = await checkAnswer(answer, { readiness, tools, meetingId, now });
  return { mode: llm.mode, meeting_id: meetingId, ...checked, tool_calls: tools.calls };
}
