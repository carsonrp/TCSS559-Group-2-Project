import { clearSession, getToken, Session } from './auth';

export const API_URL = (process.env.REACT_APP_API_URL || 'http://localhost:3000').replace(/\/$/, '');

/**
 * GraphQL Service endpoint, used for Meeting Insights. Docker builds use
 * "/graphql", which nginx proxies to the GraphQL Service; it forwards the
 * caller's JWT to the Monolith, which checks it.
 */
export const GRAPHQL_URL = process.env.REACT_APP_GRAPHQL_URL || 'http://localhost:3030/graphql';

/** Where the API is, for error messages ("/" builds use the page's own origin). */
export const API_BASE_LABEL = API_URL || window.location.origin;

export type MeetingStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled' | string;

export interface MeetingSummary {
  id: number;
  title: string;
  description: string | null;
  start_time: string;
  end_time: string;
  organizer_id: number;
  status: MeetingStatus;
  organizer_name: string;
  attendee_count: number;
}

export interface Person {
  id: number;
  name: string;
  email: string;
  role: string;
  department: string | null;
  team: string | null;
  timezone: string;
}

export interface MeetingAttendee extends Omit<Person, 'id'> {
  user_id: number;
  required: boolean;
}

export interface MeetingDetail {
  id: number;
  title: string;
  description: string | null;
  start_time: string;
  end_time: string;
  organizer_id: number;
  status: MeetingStatus;
  google_event_id: string | null;
  created_at: string;
  organizer: Person;
  attendees: MeetingAttendee[];
}

export interface CreateMeetingPayload {
  title: string;
  description?: string;
  start_time: string;
  end_time: string;
  organizer_id: number;
  attendees: { user_id: number; required: boolean }[];
}

export class ApiError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });

  const body = await response.json().catch(() => null);

  // The token was rejected (expired, or signed with another secret): sign out
  // so the app shows the login screen again.
  if (response.status === 401 && token) {
    clearSession();
  }

  if (!response.ok) {
    const err = body?.error ?? body;
    const detailMessages = Array.isArray(err?.details)
      ? err.details.map((d: { message?: string }) => d.message).filter(Boolean).join(', ')
      : '';
    const message = detailMessages || err?.message || `Request failed (${response.status})`;
    throw new ApiError(message, response.status, err?.details);
  }

  return (body && typeof body === 'object' && 'data' in body ? body.data : body) as T;
}

interface GraphQLErrorEntry {
  message: string;
  extensions?: { status?: number; code?: string; details?: unknown };
}

/**
 * Runs a GraphQL query against the GraphQL Service and returns data[field].
 * Errors carry the upstream HTTP status in extensions.status, so they become
 * the same ApiError (and the same sign-out on 401) as REST calls.
 */
async function graphqlRequest<T>(query: string, variables: Record<string, unknown>, field: string): Promise<T> {
  const token = getToken();
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });

  const body = await response.json().catch(() => null);
  const errors: GraphQLErrorEntry[] = Array.isArray(body?.errors) ? body.errors : [];

  if (!response.ok || errors.length) {
    const first = errors[0];
    const status = first?.extensions?.status ?? (response.ok ? 500 : response.status);
    if (status === 401 && token) {
      clearSession();
    }
    const restError = body?.error;
    const details = first?.extensions?.details ?? restError?.details;
    const detailMessages = Array.isArray(details)
      ? details.map((d: { message?: string }) => d.message).filter(Boolean).join(', ')
      : '';
    const message = detailMessages || first?.message || restError?.message || `Request failed (${response.status})`;
    throw new ApiError(message, status, details);
  }

  const result = body?.data?.[field];
  if (result == null) {
    throw new ApiError('No data returned', 404);
  }
  return result as T;
}

/** POST /api/auth/login. The response is { token, user } without a data wrapper. */
export async function login(email: string, password: string): Promise<Session> {
  const response = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await response.json().catch(() => null);

  if (!response.ok || !body?.token) {
    const err = body?.error;
    const detailMessages = Array.isArray(err?.details)
      ? err.details.map((d: { message?: string }) => d.message).filter(Boolean).join(', ')
      : '';
    throw new ApiError(
      detailMessages || err?.message || `Sign-in failed (${response.status})`,
      response.status,
      err?.details
    );
  }

  return { token: body.token, user: body.user };
}

export function fetchMeetings(start: Date, end: Date, signal?: AbortSignal) {
  const params = new URLSearchParams({ start: start.toISOString(), end: end.toISOString() });
  return request<MeetingSummary[]>(`/api/meetings?${params}`, { signal });
}

export function fetchMeeting(id: number | string) {
  return request<MeetingDetail>(`/api/meetings/${id}`);
}

export function createMeeting(payload: CreateMeetingPayload) {
  return request<MeetingDetail>('/api/meetings', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** PUT /api/meetings/{id}. The Monolith applies its schedule, conflict and dependency rules. */
export function updateMeeting(id: number, changes: Partial<Pick<MeetingDetail, 'title' | 'description' | 'start_time' | 'end_time' | 'status'>>) {
  return request<MeetingDetail>(`/api/meetings/${id}`, {
    method: 'PUT',
    body: JSON.stringify(changes),
  });
}

// ---- Dependencies and readiness ----

export type DependencyStatus = 'satisfied' | 'pending' | 'violated' | string;

interface MeetingRef {
  id: number;
  title: string;
  start_time: string;
  end_time: string;
  status: MeetingStatus;
}

export interface MeetingDependencies {
  meeting: MeetingRef;
  upstream: { dependency_id: number; min_gap_hours: number; upstream: MeetingRef; status: DependencyStatus }[];
  downstream: { dependency_id: number; min_gap_hours: number; meeting: MeetingRef; status: DependencyStatus }[];
}

export interface ReadinessItem {
  prerequisite_id: number;
  kind: 'action_item' | 'document' | string;
  title: string;
  due_date: string | null;
  reason: string;
}

export interface Readiness {
  meeting_id: number;
  status: 'ready' | 'at_risk' | 'not_ready';
  blocking: ReadinessItem[];
  at_risk: ReadinessItem[];
  complete: ReadinessItem[];
  warnings: ReadinessItem[];
  counts: { required: number; required_done: number; optional_open: number };
}

export function fetchDependencies(meetingId: number) {
  return request<MeetingDependencies>(`/api/meetings/${meetingId}/dependencies`);
}

/** POST /api/meetings/{id}/dependencies. The Monolith rejects loops, duplicates and gaps that the schedule breaks. */
export function addDependency(meetingId: number, upstreamMeetingId: number, minGapHours: number) {
  return request<unknown>(`/api/meetings/${meetingId}/dependencies`, {
    method: 'POST',
    body: JSON.stringify({ upstream_meeting_id: upstreamMeetingId, min_gap_hours: minGapHours }),
  });
}

export function addPrerequisite(
  meetingId: number,
  prerequisite:
    | { kind: 'action_item'; action_item_id: number; required: boolean }
    | { kind: 'document'; title: string; due_date: string | null; required: boolean }
) {
  return request<unknown>(`/api/meetings/${meetingId}/prerequisites`, {
    method: 'POST',
    body: JSON.stringify(prerequisite),
  });
}

export function fetchOpenActionItems() {
  return request<ActionItem[]>('/api/action-items?status=open');
}

export function fetchReadiness(meetingId: number) {
  return request<Readiness>(`/api/meetings/${meetingId}/readiness`);
}

export interface ConflictCheck {
  conflict: boolean;
  conflictingMeetings: { meetingId: number; title: string }[];
}

/** GET /api/meetings/validate: is anyone already booked in this window? */
export function checkConflicts(start: Date, end: Date, userIds: number[], signal?: AbortSignal) {
  const params = new URLSearchParams({ start: start.toISOString(), end: end.toISOString(), attendees: userIds.join(',') });
  return request<ConflictCheck>(`/api/meetings/validate?${params}`, { signal });
}

export function deleteMeeting(id: number) {
  return request<void>(`/api/meetings/${id}`, { method: 'DELETE' });
}

export function addAttendee(meetingId: number, userId: number, required: boolean) {
  return request<MeetingAttendee>(`/api/meetings/${meetingId}/attendees`, {
    method: 'POST',
    body: JSON.stringify({ user_id: userId, required }),
  });
}

export function removeAttendee(meetingId: number, userId: number) {
  return request<void>(`/api/meetings/${meetingId}/attendees/${userId}`, { method: 'DELETE' });
}

// ---- Action items ----

export type ActionItemStatus = 'proposed' | 'open' | 'done' | 'dropped' | 'rejected';

export interface ActionItem {
  id: number;
  source_meeting_id: number;
  owner_id: number | null;
  description: string;
  due_date: string | null;
  status: ActionItemStatus;
  origin: 'manual' | 'ai';
  evidence_quote: string | null;
  created_at: string;
  updated_at: string;
}

/** Status changes the Monolith allows (actionItemService TRANSITIONS). */
export const ACTION_ITEM_TRANSITIONS: Record<ActionItemStatus, ActionItemStatus[]> = {
  proposed: ['open', 'rejected'],
  open: ['done', 'dropped'],
  done: ['open'],
  dropped: [],
  rejected: [],
};

export function fetchActionItems(meetingId: number) {
  return request<ActionItem[]>(`/api/action-items?meeting_id=${meetingId}`);
}

/** POST /api/meetings/{id}/action-items. With origin "ai" the item starts as proposed. */
export function createActionItem(
  meetingId: number,
  item: { description: string; owner_id: number | null; due_date: string | null; evidence_quote?: string | null; origin?: 'manual' | 'ai' }
) {
  return request<ActionItem>(`/api/meetings/${meetingId}/action-items`, {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

export function updateActionItemStatus(id: number, status: ActionItemStatus) {
  return request<ActionItem>(`/api/action-items/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function updateActionItem(id: number, changes: { owner_id?: number | null; due_date?: string | null }) {
  return request<ActionItem>(`/api/action-items/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
}

export function fetchUsers() {
  return request<Person[]>('/api/users');
}

// ---- Meeting Insights ----

export type WorkingHoursReason = 'weekend' | 'starts_early' | 'ends_late' | null;

export interface InsightParticipant {
  user_id: number;
  name: string;
  role: 'organizer' | 'required' | 'optional';
  department: string | null;
  team: string | null;
  within_working_hours: boolean;
  reason: WorkingHoursReason;
  time_zone: string;
  local_start: string;
  local_end: string;
}

export interface InsightConflict {
  user_id: number;
  name: string | null;
  meeting_id: number;
  title: string;
  start_time: string;
  end_time: string;
}

export interface MeetingInsights {
  meeting_id: number;
  title: string;
  status: MeetingStatus;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  participant_count: number;
  required_count: number;
  optional_count: number;
  person_hours: number;
  departments: string[];
  time_zones: { time_zone: string; count: number }[];
  outside_working_hours_count: number;
  conflict_count: number;
  participants: InsightParticipant[];
  conflicts: InsightConflict[];
}

export interface InsightsDay {
  /** Local calendar date (YYYY-MM-DD) in range.time_zone. */
  date: string;
  meetings: number;
  meeting_hours: number;
  person_hours: number;
}

export interface InsightsSummary {
  range: { start: string | null; end: string | null; time_zone: string };
  totals: {
    meetings: number;
    active_meetings: number;
    meeting_hours: number;
    person_hours: number;
    average_duration_minutes: number;
    average_participants: number;
    meetings_outside_working_hours: number;
  };
  attendance: { required: number; optional: number; optional_share: number };
  by_status: { status: MeetingStatus; count: number }[];
  by_day: InsightsDay[];
  by_department: { department: string; person_hours: number; meetings: number }[];
  people: {
    user_id: number;
    name: string;
    department: string;
    meetings: number;
    hours: number;
    outside_working_hours: number;
  }[];
  outside_working_hours: {
    meeting_id: number;
    title: string;
    start_time: string;
    user_id: number;
    name: string;
    local_start: string;
    time_zone: string;
    reason: WorkingHoursReason;
  }[];
}

const MEETING_INSIGHTS_QUERY = `
  query MeetingInsights($id: Int!) {
    meetingInsights(id: $id) {
      meeting_id title status start_time end_time duration_minutes
      participant_count required_count optional_count person_hours departments
      time_zones { time_zone count }
      outside_working_hours_count conflict_count
      participants {
        user_id name role department team within_working_hours reason
        time_zone local_start local_end
      }
      conflicts { user_id name meeting_id title start_time end_time }
    }
  }
`;

const INSIGHTS_SUMMARY_QUERY = `
  query InsightsSummary($start: String!, $end: String!, $tz: String) {
    insightsSummary(start: $start, end: $end, tz: $tz) {
      range { start end time_zone }
      totals {
        meetings active_meetings meeting_hours person_hours
        average_duration_minutes average_participants meetings_outside_working_hours
      }
      attendance { required optional optional_share }
      by_status { status count }
      by_day { date meetings meeting_hours person_hours }
      by_department { department person_hours meetings }
      people { user_id name department meetings hours outside_working_hours }
      outside_working_hours {
        meeting_id title start_time user_id name local_start time_zone reason
      }
    }
  }
`;

/** Per-meeting insights, read through the GraphQL Service. */
export function fetchMeetingInsights(id: number | string) {
  return graphqlRequest<MeetingInsights>(MEETING_INSIGHTS_QUERY, { id: Number(id) }, 'meetingInsights');
}

/** The browser's IANA time zone, so daily totals line up with the user's own days. */
export const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function insightsSummaryParams(start: Date, end: Date) {
  return new URLSearchParams({ start: start.toISOString(), end: end.toISOString(), tz: browserTimeZone() });
}

/** Range summary, read through the GraphQL Service. (Live updates still use the SSE stream.) */
export function fetchInsightsSummary(start: Date, end: Date) {
  return graphqlRequest<InsightsSummary>(
    INSIGHTS_SUMMARY_QUERY,
    { start: start.toISOString(), end: end.toISOString(), tz: browserTimeZone() },
    'insightsSummary'
  );
}
