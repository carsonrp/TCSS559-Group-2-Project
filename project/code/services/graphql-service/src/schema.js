import { readFileSync } from 'node:fs';
import { buildSchema, GraphQLError, Kind } from 'graphql';
import { verifyJwt } from './auth.js';

// Loads schema.graphql and attaches the resolvers.
//
// Every resolver reads the Monolith's REST API with the caller's JWT, so the
// Monolith keeps all authentication, authorization (403 for non-admins on
// insights) and business rules. REST calls are cached per request (see
// createContext): the user list at most once, each meeting at most once.

export const typeDefs = readFileSync(new URL('./schema.graphql', import.meta.url), 'utf8');
export const schema = buildSchema(typeDefs);

// ---- REST access ----------------------------------------------------------

function monolithUrl() {
  return process.env.MONOLITH_URL || 'http://localhost:3000';
}

/** Call a Monolith path and return the whole JSON body; errors keep the HTTP status. */
async function rest(ctx, path, { method = 'GET', payload } = {}) {
  const headers = ctx.authorization ? { authorization: ctx.authorization } : {};
  if (payload !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(new URL(path, monolithUrl()), {
    method,
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const upstream = body?.error ?? {};
    throw new GraphQLError(upstream.message || `Monolith returned HTTP ${response.status}`, {
      extensions: {
        code: upstream.code || 'UPSTREAM_ERROR',
        status: response.status,
        details: upstream.details ?? null,
      },
    });
  }
  return body;
}

/** Same request, same promise, for the rest of this GraphQL request. */
function cached(ctx, key, load) {
  if (!ctx.cache.has(key)) ctx.cache.set(key, load());
  return ctx.cache.get(key);
}

/** GET with a query string; undefined/null parameters are left out. */
function withQuery(path, params) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) search.set(key, String(value));
  });
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

const getData = (ctx, path) => cached(ctx, path, async () => (await rest(ctx, path)).data);

const usersById = (ctx) =>
  cached(ctx, 'users', async () => {
    const users = (await rest(ctx, '/api/users')).data ?? [];
    return new Map(users.map((u) => [Number(u.id), u]));
  });

const findUser = async (ctx, id) => (id == null ? null : (await usersById(ctx)).get(Number(id)) ?? null);

const meetingDetail = (ctx, id) => getData(ctx, `/api/meetings/${id}`);

function notImplemented(field, needs) {
  return () => {
    throw new GraphQLError(`${field} is not implemented yet (needs ${needs})`, {
      extensions: { code: 'NOT_IMPLEMENTED', status: 501, details: { needs } },
    });
  };
}

/** A person row from an attendee entry (GET /api/meetings/{id} attendees). */
function attendeeUser(a) {
  return {
    id: a.user_id,
    name: a.name,
    email: a.email,
    role: a.role,
    department: a.department ?? null,
    team: a.team ?? null,
    timezone: a.timezone,
  };
}

// ---- Resolvers --------------------------------------------------------------

// ---- Mutations: role check ---------------------------------------------------

/** Roles allowed to run mutations (MUTATION_ROLES, comma separated). */
function mutationRoles() {
  return (process.env.MUTATION_ROLES || 'admin,user').split(',').map((r) => r.trim()).filter(Boolean);
}

/** The caller must have a valid JWT whose role may write; the Monolith checks again. */
function requireWriter(ctx) {
  if (!ctx.user) {
    throw new GraphQLError('Sign in with a valid token to run mutations', {
      extensions: { code: 'UNAUTHENTICATED', status: 401 },
    });
  }
  const allowed = mutationRoles();
  if (!allowed.includes(ctx.user.role)) {
    throw new GraphQLError(`Role '${ctx.user.role}' may not run mutations`, {
      extensions: { code: 'FORBIDDEN', status: 403, details: { allowed_roles: allowed } },
    });
  }
}

/** Copies only the keys the caller set, so PATCH leaves the rest unchanged. */
function defined(input) {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
}

const resolvers = {
  Mutation: {
    async createActionItem(_p, { meeting_id, input }, ctx) {
      requireWriter(ctx);
      const body = await rest(ctx, `/api/meetings/${meeting_id}/action-items`, { method: 'POST', payload: defined(input) });
      return body.data;
    },

    async updateActionItem(_p, { id, input }, ctx) {
      requireWriter(ctx);
      const changes = defined(input);
      if (Object.keys(changes).length === 0) {
        throw new GraphQLError('Give at least one field to change', { extensions: { code: 'BAD_USER_INPUT', status: 400 } });
      }
      const body = await rest(ctx, `/api/action-items/${id}`, { method: 'PATCH', payload: changes });
      return body.data;
    },
  },

  Query: {
    health: () => 'ok',
    me: notImplemented('Query.me', 'GET /api/auth/me'),

    async meetings(_p, { start, end, page, limit }, ctx) {
      const body = await rest(ctx, withQuery('/api/meetings', { start, end, page, limit }));
      return { items: body.data ?? [], pagination: body.pagination ?? null };
    },

    async meeting(_p, { id }, ctx) {
      try {
        return await meetingDetail(ctx, id);
      } catch (error) {
        if (error.extensions?.status === 404) return null;
        throw error;
      }
    },

    users: async (_p, _a, ctx) => [...(await usersById(ctx)).values()],
    user: (_p, { id }, ctx) => findUser(ctx, id),

    actionItems: (_p, { meeting_id, owner_id, status }, ctx) =>
      getData(ctx, withQuery('/api/action-items', { meeting_id, owner_id, status })),

    async commonAvailability(_p, { user_ids }, ctx) {
      const body = await rest(ctx, withQuery('/api/meetings/availability/common', { attendees: user_ids.join(',') }));
      return body.availableSlots ?? [];
    },

    async conflictCheck(_p, { start, end, attendee_ids }, ctx) {
      const body = await rest(ctx, withQuery('/api/meetings/validate', { start, end, attendees: attendee_ids.join(',') }));
      return {
        conflict: Boolean(body.conflict),
        conflicting_meetings: (body.conflictingMeetings ?? []).map((m) => ({ meeting_id: m.meetingId, title: m.title })),
      };
    },

    meetingInsights: (_p, { id }, ctx) => getData(ctx, `/api/insights/meetings/${id}`),
    insightsSummary: (_p, { start, end, tz }, ctx) => getData(ctx, withQuery('/api/insights/summary', { start, end, tz })),
  },

  Meeting: {
    // Meetings can arrive as a full record (GET /api/meetings/{id}), a list row,
    // or a summary (dependencies, action items). Missing scalar fields are read
    // from the full record, which is cached per request.
    ...Object.fromEntries(
      ['title', 'description', 'start_time', 'end_time', 'status', 'organizer_id', 'google_event_id', 'created_at'].map((field) => [
        field,
        async (m, _a, ctx) => (field in m ? m[field] : (await meetingDetail(ctx, m.id))[field] ?? null),
      ])
    ),

    attendee_count: async (m, _a, ctx) =>
      m.attendee_count ?? (m.attendees ?? (await meetingDetail(ctx, m.id)).attendees ?? []).length,

    organizer: async (m, _a, ctx) =>
      m.organizer ?? (await meetingDetail(ctx, m.id)).organizer ?? findUser(ctx, m.organizer_id),

    attendees: async (m, _a, ctx) =>
      (m.attendees ?? (await meetingDetail(ctx, m.id)).attendees ?? []).map((a) => ({ ...a, user: attendeeUser(a) })),

    insights: (m, _a, ctx) => getData(ctx, `/api/insights/meetings/${m.id}`),

    async dependencies(m, _a, ctx) {
      const deps = await getData(ctx, `/api/meetings/${m.id}/dependencies`);
      const edge = (e, meeting) => ({ dependency_id: e.dependency_id, min_gap_hours: e.min_gap_hours, status: e.status, meeting });
      return {
        upstream: (deps?.upstream ?? []).map((e) => edge(e, e.upstream)),
        downstream: (deps?.downstream ?? []).map((e) => edge(e, e.meeting)),
      };
    },

    async dependency_check(m, _a, ctx) {
      // This endpoint answers without a data wrapper, in camelCase.
      const s = await cached(ctx, `dependency-status:${m.id}`, () => rest(ctx, `/api/meetings/${m.id}/dependency-status`));
      return {
        meeting_id: s.meetingId,
        blocked: Boolean(s.blocked),
        parent_meetings: s.parentMeetings ?? [],
        child_meetings: s.childMeetings ?? [],
        violations: (s.dependencyViolations ?? []).map((v) => ({
          parent_meeting_id: v.parentMeetingId,
          parent_status: v.parentStatus,
          earliest_allowed_start: v.earliestAllowedStart ?? null,
          actual_start: v.actualStart ?? null,
        })),
      };
    },

    readiness: (m, _a, ctx) => getData(ctx, `/api/meetings/${m.id}/readiness`),

    action_items: (m, { status }, ctx) =>
      getData(ctx, withQuery('/api/action-items', { meeting_id: m.id, status })),

    calendar_event: notImplemented('Meeting.calendar_event', 'GET /calendar/events/by-meeting/{meetingId}'),
    schedule_changes: notImplemented('Meeting.schedule_changes', 'GET /api/meetings/{id}/schedule-changes'),
  },

  Attendee: {
    user: (a) => a.user ?? attendeeUser(a),
  },

  User: {
    availability: (u, _a, ctx) => getData(ctx, `/api/users/${u.id}/availability`),
    action_items: (u, { status }, ctx) => getData(ctx, withQuery('/api/action-items', { owner_id: u.id, status })),
  },

  ReadinessEntry: {
    owner: (e, _a, ctx) => findUser(ctx, e.owner_id),
  },

  ActionItem: {
    source_meeting: (item) => (item.source_meeting_id == null ? null : { id: item.source_meeting_id }),
    owner: (item, _a, ctx) => findUser(ctx, item.owner_id),
  },
};

// ---- DateTime scalar ----------------------------------------------------------

function parseDateTime(value) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new GraphQLError(`DateTime must be an ISO 8601 date-time string, got: ${JSON.stringify(value)}`);
  }
  return value;
}

const dateTime = schema.getType('DateTime');
dateTime.serialize = (value) => (value instanceof Date ? value.toISOString() : String(value));
dateTime.parseValue = parseDateTime;
dateTime.parseLiteral = (ast) => {
  if (ast.kind !== Kind.STRING) throw new GraphQLError('DateTime must be a string');
  return parseDateTime(ast.value);
};

// ---- Attach -------------------------------------------------------------------

for (const [typeName, fieldResolvers] of Object.entries(resolvers)) {
  const type = schema.getType(typeName);
  if (!type?.getFields) throw new Error(`Resolvers given for unknown type ${typeName}`);
  const fields = type.getFields();
  for (const [fieldName, resolve] of Object.entries(fieldResolvers)) {
    if (!fields[fieldName]) throw new Error(`Resolver given for unknown field ${typeName}.${fieldName}`);
    fields[fieldName].resolve = resolve;
  }
}

/** Per-request context: the caller's Authorization header, verified claims and a REST cache. */
export function createContext(authorization) {
  const claims = verifyJwt(authorization, process.env.JWT_SECRET);
  const user = claims ? { id: Number(claims.sub ?? claims.id), role: claims.role ?? 'user' } : null;
  return { authorization, user, cache: new Map() };
}
