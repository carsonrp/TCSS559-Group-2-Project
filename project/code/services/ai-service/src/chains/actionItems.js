import { UpstreamError } from '../tools/monolith.js';
import { validateItems } from '../validate.js';

export function participantsOf(meeting) {
  const people = [{ id: meeting.organizer_id, name: meeting.organizer?.name ?? `User ${meeting.organizer_id}` }];
  for (const attendee of meeting.attendees ?? []) {
    if (attendee.user_id !== meeting.organizer_id) {
      people.push({ id: attendee.user_id, name: attendee.name });
    }
  }
  return people;
}

export function buildMessages(meeting, participants, notes) {
  const system = [
    'You extract action items from meeting notes.',
    'Return only JSON in this shape:',
    '{"items":[{"description":string,"owner_id":integer|null,"due_date":"YYYY-MM-DD"|null,"evidence_quote":string}]}',
    'Rules:',
    '- owner_id must be one of the participant ids given, or null if the notes name no owner.',
    '- evidence_quote must be copied word for word from the notes.',
    '- due_date only when the notes state one; resolve relative dates from the meeting date.',
    '- Do not invent items that the notes do not support.',
  ].join('\n');
  const user = [
    `Meeting: ${meeting.title} on ${String(meeting.start_time).slice(0, 10)}`,
    'Participants:',
    ...participants.map((p) => `${p.id}: ${p.name}`),
    'Notes:',
    notes,
  ].join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

// Mock output is built from the notes, so validation and saving still run for
// real: any sentence that names a participant and says "will" becomes an item.
export function mockActionItems(notes, participants) {
  const sentences = notes.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const items = [];
  for (const sentence of sentences) {
    if (!/\bwill\b/i.test(sentence)) continue;
    const owner = participants.find((p) => {
      const first = p.name?.split(/\s+/)[0];
      return first && new RegExp(`\\b${first}\\b`, 'i').test(sentence);
    });
    if (!owner) continue;
    items.push({
      description: sentence.replace(/[.!?]$/, ''),
      owner_id: owner.id,
      due_date: sentence.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
      evidence_quote: sentence,
    });
  }
  return { items };
}

function toResult(item) {
  return {
    action_item_id: item.id,
    description: item.description,
    owner_id: item.owner_id,
    due_date: item.due_date,
    status: item.status,
    evidence_quote: item.evidence_quote,
  };
}

export async function runActionItemChain({ meetingId, notes, save = true, token }, { llm, monolith }) {
  const meeting = await monolith.getMeeting(meetingId, token);
  const participants = participantsOf(meeting);

  const output = await llm.completeJson(buildMessages(meeting, participants, notes), () =>
    mockActionItems(notes, participants)
  );
  const { accepted, rejected } = validateItems(output?.items, { notes, participants });

  if (!save) {
    return { mode: llm.mode, meeting_id: meetingId, saved: false, proposed: accepted, rejected };
  }

  const created = [];
  for (const item of accepted) {
    try {
      const record = await monolith.createActionItem(meetingId, { ...item, origin: 'ai' }, token);
      created.push(toResult(record));
    } catch (error) {
      if (error instanceof UpstreamError && error.status === 422) {
        rejected.push({ item, reason: error.code });
      } else {
        throw error;
      }
    }
  }
  return { mode: llm.mode, meeting_id: meetingId, saved: true, created, rejected };
}
