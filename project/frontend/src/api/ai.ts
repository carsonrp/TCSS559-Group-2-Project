import { ApiError } from './meetings';
import { clearSession, getToken } from './auth';

// AI Service (project/code/services/ai-service). Docker builds call it through
// nginx at /ai; development calls http://localhost:3040. The service passes
// the caller's JWT to the Monolith, so the AI can only read or propose what
// the signed-in user could.
//
// Both chains only propose. Saving action items and changing a meeting are
// separate, explicit calls to the Monolith (see api/meetings.ts).

export const AI_URL = (process.env.REACT_APP_AI_URL || 'http://localhost:3040').replace(/\/$/, '');

export type AiMode = 'live' | 'mock';

export interface AiStep {
  step: string;
  status: 'ok' | 'error';
  latency_ms: number;
  error?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
}

interface AiRun {
  mode: AiMode;
  meeting_id: number;
  request_id: string;
  steps: AiStep[];
}

export interface ProposedActionItem {
  description: string;
  owner_id: number | null;
  due_date: string | null;
  evidence_quote: string;
}

export interface RejectedItem {
  item: unknown;
  reason: string;
}

export interface ActionItemSuggestions extends AiRun {
  saved: false;
  proposed: ProposedActionItem[];
  rejected: RejectedItem[];
}

export interface Briefing {
  summary: string;
  blockers: { title: string; reason: string | null }[];
  suggested_actions: string[];
}

export interface RescheduleProposal {
  start_time: string;
  end_time: string;
  reason: string | null;
  requires_confirmation: true;
}

export interface MeetingPrep extends AiRun {
  briefing: Briefing;
  reschedule_proposal: RescheduleProposal | null;
  rejected: RejectedItem[];
  tool_calls: { name: string; arguments: unknown }[];
}

/** An AI error, with the request id that matches the AI Service's log lines. */
export class AiError extends ApiError {
  requestId: string | null;

  constructor(message: string, status: number, code: string | null, requestId: string | null) {
    super(message, status, { code });
    this.requestId = requestId;
  }
}

const FRIENDLY: Record<string, string> = {
  LLM_UNAVAILABLE: "The AI couldn't produce a usable answer, so nothing was saved. Try again in a moment.",
  MONOLITH_UNAVAILABLE: "The AI Service couldn't reach MeetingLoop's API. Try again in a moment.",
  STT_UNAVAILABLE: "The audio couldn't be transcribed. Try again, or record or upload it again.",
  AUDIO_TOO_LARGE: 'The audio is too large (25 MB at most). Record a shorter clip or compress the file.',
  UNSUPPORTED_AUDIO: 'That audio format is not supported. Use webm, ogg, m4a/mp4, mp3, wav or flac.',
};

async function aiPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return aiSend<T>(path, JSON.stringify(body), 'application/json', signal);
}

async function aiSend<T>(path: string, body: BodyInit, contentType: string, signal?: AbortSignal): Promise<T> {
  const token = getToken();
  let response: Response;
  try {
    response = await fetch(`${AI_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body,
      signal,
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new AiError('The AI Service is not reachable. Is it running?', 0, 'NETWORK_ERROR', null);
  }

  const json = await response.json().catch(() => null);
  if (response.status === 401 && token) clearSession();
  if (!response.ok) {
    const err = json?.error ?? {};
    const code: string | null = err.code ?? null;
    const message = (code && FRIENDLY[code]) || err.message || `AI request failed (${response.status})`;
    throw new AiError(message, response.status, code, json?.data?.request_id ?? null);
  }
  return json.data as T;
}

/** Chain 1 without saving: proposed action items from meeting notes, already checked by the service. */
export function suggestActionItems(meetingId: number, notes: string, signal?: AbortSignal) {
  return aiPost<ActionItemSuggestions>('/chains/action-items', { meeting_id: meetingId, notes, save: false }, signal);
}

/** Chain 2: briefing, blockers, suggested actions and, maybe, a free time to move the meeting to. */
export function prepareMeeting(meetingId: number, question: string | undefined, signal?: AbortSignal) {
  const body = question?.trim() ? { meeting_id: meetingId, question: question.trim() } : { meeting_id: meetingId };
  return aiPost<MeetingPrep>('/chains/meeting-prep', body, signal);
}

// ---- Audio to meeting ----

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export interface Transcript {
  mode: AiMode;
  text: string;
  language: string | null;
  duration_seconds: number | null;
  request_id: string;
  steps: AiStep[];
}

export interface MeetingDraft {
  title: string;
  description: string | null;
  start_time: string | null;
  end_time: string | null;
  organizer_id: number | null;
  organizer_name: string | null;
  attendees: { user_id: number; name: string; required: boolean }[];
}

export interface MeetingDraftResult {
  mode: AiMode;
  time_zone: string;
  draft: MeetingDraft;
  unmatched_people: string[];
  warnings: { code: string; message: string }[];
  conflicts: { meeting_id: number; title: string }[];
  rejected: RejectedItem[];
  request_id: string;
  steps: AiStep[];
}

/** Audio (a recording or an uploaded file) to text, via the AI Service's speech-to-text. */
export function transcribeAudio(audio: Blob, signal?: AbortSignal) {
  return aiSend<Transcript>('/transcribe', audio, audio.type || 'application/octet-stream', signal);
}

/** Text to a meeting draft in the browser's time zone. Nothing is created. */
export function draftMeeting(text: string, signal?: AbortSignal) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return aiPost<MeetingDraftResult>('/chains/meeting-draft', { text, time_zone: timeZone }, signal);
}

/** Readable text for the reasons the service rejects AI output. */
export function rejectionLabel(reason: string) {
  const labels: Record<string, string> = {
    OWNER_NOT_PARTICIPANT: "the owner isn't in this meeting",
    QUOTE_NOT_IN_NOTES: "its quote isn't in the notes word for word",
    MISSING_QUOTE: 'no quote from the notes',
    MISSING_DESCRIPTION: 'no description',
    INVALID_DUE_DATE: "the due date isn't a valid date",
    NOT_AN_OBJECT: 'not a valid item',
    ITEMS_NOT_ARRAY: 'the AI returned no list of items',
    BLOCKER_NOT_IN_READINESS: "it isn't one of the meeting's prerequisites",
    INVALID_TIME: "the suggested time isn't valid",
    TIME_IN_PAST: 'the suggested time is in the past',
    SLOT_CONFLICT: 'the suggested time clashes with a participant’s meetings',
    ATTENDEE_NOT_A_USER: "the attendee isn't a MeetingLoop user",
    ORGANIZER_NOT_A_USER: "the organizer isn't a MeetingLoop user",
  };
  return labels[reason] ?? reason;
}
