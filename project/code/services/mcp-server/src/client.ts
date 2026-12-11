// MeetingLoop API client for the MCP server.
//
// Every call goes to the Monolith (or to the AI Service, which forwards to the
// Monolith) with the configured user's JWT, so the MCP server can only read
// what that user could read in the app. It never changes data: the AI chains
// run without saving.

export interface ClientConfig {
  /** Monolith base URL, e.g. http://localhost:3000 */
  apiUrl: string;
  /** AI Service base URL, e.g. http://localhost:3040 */
  aiUrl: string;
  /** A JWT from POST /api/auth/login. */
  token?: string;
  /** Or sign in with these (and again when the token expires). */
  email?: string;
  password?: string;
  /** Timeout for Monolith calls, in ms. */
  timeoutMs?: number;
  /** Timeout for AI Service calls, in ms (a live meeting-prep run can take a minute). */
  aiTimeoutMs?: number;
}

/** An error from MeetingLoop, with its HTTP status and error code. */
export class MeetingLoopError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details: unknown = null
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | undefined>;

interface Participant {
  id: number;
  name: string;
}

export interface MeetingDetail {
  id: number;
  title: string;
  start_time: string;
  end_time: string;
  status: string;
  organizer_id: number;
  organizer?: { id: number; name: string };
  attendees?: { user_id: number; name: string; required: boolean }[];
  [key: string]: unknown;
}

function withQuery(url: string, query?: Query) {
  const params = new URLSearchParams();
  Object.entries(query ?? {}).forEach(([key, value]) => {
    if (value !== undefined) params.set(key, String(value));
  });
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

export function participantsOf(meeting: MeetingDetail): Participant[] {
  const people: Participant[] = [{ id: meeting.organizer_id, name: meeting.organizer?.name ?? `User ${meeting.organizer_id}` }];
  for (const attendee of meeting.attendees ?? []) {
    if (attendee.user_id !== meeting.organizer_id) people.push({ id: attendee.user_id, name: attendee.name });
  }
  return people;
}

export function createClient(config: ClientConfig) {
  const apiUrl = config.apiUrl.replace(/\/$/, '');
  const aiUrl = config.aiUrl.replace(/\/$/, '');
  const canSignIn = Boolean(config.email && config.password);
  let token: string | null = config.token ?? null;
  let signingIn: Promise<string> | null = null;

  async function signIn(): Promise<string> {
    // One sign-in at a time, shared by concurrent tool calls.
    signingIn ??= (async () => {
      try {
        const body = await send(`${apiUrl}/api/auth/login`, 'POST', { email: config.email, password: config.password }, null, config.timeoutMs);
        if (typeof body?.token !== 'string') throw new MeetingLoopError('Sign-in returned no token', 502, 'SIGN_IN_FAILED');
        token = body.token;
        return body.token as string;
      } finally {
        signingIn = null;
      }
    })();
    return signingIn;
  }

  async function send(url: string, method: string, body: unknown, bearer: string | null, timeoutMs = 10000) {
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = (error as Error).name === 'TimeoutError';
      throw new MeetingLoopError(
        timedOut ? `No answer from ${new URL(url).origin} within ${Math.round(timeoutMs / 1000)} s` : `Cannot reach ${new URL(url).origin}`,
        timedOut ? 504 : 503,
        timedOut ? 'TIMEOUT' : 'UNREACHABLE'
      );
    }
    const json = await response.json().catch(() => null);
    if (!response.ok) {
      const err = json?.error ?? {};
      throw new MeetingLoopError(err.message ?? `HTTP ${response.status}`, response.status, err.code ?? 'HTTP_ERROR', err.details ?? null);
    }
    return json;
  }

  /** Calls MeetingLoop as the configured user; signs in (again) when needed. */
  async function call(base: string, method: string, path: string, options: { query?: Query; body?: unknown; timeoutMs?: number } = {}) {
    const url = withQuery(`${base}${path}`, options.query);
    if (!token && canSignIn) await signIn();
    if (!token) {
      throw new MeetingLoopError('No MeetingLoop credentials: set MEETINGLOOP_TOKEN, or MEETINGLOOP_EMAIL and MEETINGLOOP_PASSWORD', 401, 'NO_CREDENTIALS');
    }
    try {
      return await send(url, method, options.body, token, options.timeoutMs);
    } catch (error) {
      // Tokens expire (JWT_EXPIRATION, 1 day by default): sign in again once.
      if (error instanceof MeetingLoopError && error.status === 401 && canSignIn) {
        return send(url, method, options.body, await signIn(), options.timeoutMs);
      }
      throw error;
    }
  }

  const api = (method: string, path: string, options?: { query?: Query; body?: unknown }) =>
    call(apiUrl, method, path, { ...options, timeoutMs: config.timeoutMs });
  const ai = (path: string, body: unknown) => call(aiUrl, 'POST', path, { body, timeoutMs: config.aiTimeoutMs ?? 120000 });
  const data = (body: any) => body?.data ?? body;
  const getMeeting = async (id: number): Promise<MeetingDetail> => data(await api('GET', `/api/meetings/${id}`));

  return {
    async listMeetings(start: string, end: string) {
      return data(await api('GET', '/api/meetings', { query: { start, end } }));
    },
    getMeeting,
    async getReadiness(id: number) {
      return data(await api('GET', `/api/meetings/${id}/readiness`));
    },
    async getDependencies(id: number) {
      return data(await api('GET', `/api/meetings/${id}/dependencies`));
    },
    async listActionItems(meetingId: number, status?: string) {
      return data(await api('GET', '/api/action-items', { query: { meeting_id: meetingId, status } }));
    },
    /** Whether a time is free for every participant of the meeting (organizer and attendees). */
    async checkSlot(meetingId: number, start: string, end: string) {
      const meeting = await getMeeting(meetingId);
      const ids = participantsOf(meeting).map((p) => p.id);
      const result = await api('GET', '/api/meetings/validate', { query: { start, end, attendees: ids.join(',') } });
      return {
        conflict: Boolean(result?.conflict),
        conflicting_meetings: (result?.conflictingMeetings ?? []).map((m: { meetingId: number; title: string }) => ({
          meeting_id: m.meetingId,
          title: m.title,
        })),
        checked_participant_ids: ids,
      };
    },
    async getMeetingInsights(id: number) {
      return data(await api('GET', `/api/insights/meetings/${id}`));
    },
    /** AI chain 1 without saving: action items proposed from notes, already checked by the AI Service. */
    async suggestActionItems(meetingId: number, notes: string) {
      return data(await ai('/chains/action-items', { meeting_id: meetingId, notes, save: false }));
    },
    /** AI chain 2: briefing, blockers, suggested actions, maybe a reschedule proposal (never applied). */
    async prepareMeeting(meetingId: number, question?: string) {
      return data(await ai('/chains/meeting-prep', question ? { meeting_id: meetingId, question } : { meeting_id: meetingId }));
    },
  };
}

export type MeetingLoopClient = ReturnType<typeof createClient>;
