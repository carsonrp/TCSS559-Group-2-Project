# MeetingLoop Phase III Architecture

## Updated architecture

```text
Browser
  | static files + /api/*
  v
Frontend: nginx (:8080) -- serves the React build, proxies /api/* to the Monolith
  | REST + JWT
  v
Gateway / MeetingLoop Monolith (:3000)
  |-- PostgreSQL (meeting, auth, calendar-fallback, notification records)
  |-- Calendar Service (:3010) -- Google Calendar API
  |-- Notification Service (:3020) -- SMTP Email API
  |-- Insights Service (:3050) -- PostgreSQL (read-only)
  |-- GraphQL Service (:3030) -- MeetingLoop Monolith (meetings and insights)
  `-- AI Service (:3040) -- configured LLM API

ops-service: Prometheus (private "ops" network, no host port) collects GET /metrics from every service above;
Grafana (:3100) and the frontend Ops tab (via the Monolith's /api/ops) read it.
```

Services use Compose DNS names (`postgres`, `monolith`, `calendar-service`,
`notification-service`, `insights-service`, `graphql-service`, and `ai-service`) for internal
communication. Only the monolith's business routes require user JWTs; service
containers are intended to be placed on a private network in production.

## Responsibilities and communication paths

| Component | Responsibility | Communication |
| --- | --- | --- |
| Gateway / Monolith | Login, meeting lifecycle, users, action items, dependency enforcement; authenticates and forwards `/api/insights` | PostgreSQL; calendar, notification, and insights HTTP services |
| Calendar Service | Local event persistence, availability calculations, Google event synchronization | PostgreSQL; Google Calendar REST API |
| Notification Service | Validate and record notification requests; send SMTP email or log in mock mode | PostgreSQL; SMTP |
| Insights Service | Meeting summary statistics, a daily series, and per-meeting insights (participants, working hours, double-bookings); live summary updates over Server-Sent Events | Read-only PostgreSQL queries; called by the Monolith over HTTP; SSE stream piped through Monolith and nginx |
| GraphQL Service | GraphQL API combining meetings, people, dependencies, readiness, action items and Meeting Insights (schema in `src/schema.graphql`); used by the frontend for insights and by GraphiQL | Forwards the caller's bearer token to Monolith REST (`/api/meetings`, `/api/insights`) |
| ops-service | Service analytics: request rates, errors, response times, process health | Prometheus collects each service's `GET /metrics` every 15 s; Grafana and the Monolith's authenticated `/api/ops` routes query it |
| AI Service | OpenAI-compatible LLM request adapter | Configured LLM API |
| PostgreSQL | Durable meeting, auth, event, dependency, and notification state | Shared by backend services |
| Google Calendar API | External calendar event create/read/update/delete | OAuth refresh-token flow over HTTPS |
| Email API | Delivers event notifications through SMTP | Notification Service |
| LLM API | Generates assistant responses | AI Service |

GraphQL exposes `POST /graphql` (proxied by nginx at `/graphql`). Its schema is
`services/graphql-service/src/schema.graphql`: meetings with their organizer,
attendees, insights, dependencies, dependency status, readiness and action
items; users with availability and action items; common availability; conflict
checks; and the insights queries. Resolvers (`src/schema.js`) call the
Monolith's REST API with the caller's JWT and cache each call per request, so
the meeting details view needs one GraphQL request. Errors carry the upstream
HTTP status in `extensions.status`; fields without a REST endpoint yet return
`NOT_IMPLEMENTED` (501). The
frontend loads Meeting Insights through it. The AI
adapter exposes `POST /assistant` with a `prompt`; it returns `503` until an LLM
endpoint, API key, and model are configured. These services each expose
`GET /health`.

## Authentication flow

1. A client submits email and password to `POST /api/auth/login`.
2. The Monolith looks up the user in `users_auth`, compares the bcrypt hash, and
   signs a JWT with `JWT_SECRET` and `JWT_EXPIRATION` (default `1d`).
3. The client sends `Authorization: Bearer <token>` on meeting, insight,
   dependency, and action-item API requests.
4. `authenticateJWT()` verifies the signature and expiry, then attaches the
   numeric user id, email, and role to `req.user`. Missing, malformed, expired,
   or invalid tokens receive HTTP 401.
   `requireRole('admin')` then limits `/api/insights` and `/api/ops` to admins;
   other roles receive HTTP 403 (and GraphQL insights queries return that 403
   in `extensions.status`).
5. GraphQL forwards the incoming bearer token unchanged when it reads meetings
   and insights from the Monolith.

Authentication accounts are separate from meeting participants. Create or
rotate an account with `npm run create-user -- <email> <password> [role]` from
`project/code`; passwords are bcrypt-hashed before storage.

## Calendar synchronization and fallback

The Monolith commits meeting data before invoking the Calendar Service. The
Calendar Service writes or updates its local `calendar_events` row first, then
attempts Google Calendar synchronization. Google API and OAuth calls use a
5-second Axios timeout and retry three times with exponential backoff.

- Google success stores the Google event id and `sync_status='synced'`.
- Google failure or missing Google credentials leaves the local event intact,
  sets `sync_status='failed'`, logs the failure, and returns the local event.
- If the Calendar Service itself is unavailable, the Monolith writes a local
  event row with `sync_status='failed'`; that integration outage alone does not
  fail meeting creation.
- Delete operations retain a local cancelled event record so failed remote
  deletion can be retried or investigated.

`sync_status` is constrained to `pending`, `synced`, or `failed`. The Calendar
Service owns normal synchronization and the Monolith's SQL fallback is only for
service unavailability.

## Notifications

Meeting lifecycle code calls the standalone Notification Service with
`POST /notifications` and a `{type, email, meetingTitle}` JSON body. Supported
types are `meeting.created`, `meeting.updated`, `meeting.deleted`,
`meeting.blocked`, `meeting.rescheduled`, and `actionitem.assigned`.

When `NOTIFICATION_MOCK_MODE=true`, the service logs and persists each message
as `mocked`, sends no email, and returns `{success:true,sent:false,mock:true}`.
Otherwise, it requires SMTP configuration, sends the email, and records the
delivery result in `notification_records`.

## Dependency enforcement flow

The Monolith's dependency module validates dependency edges (including cycle
and minimum-gap rules) in PostgreSQL transactions. When a parent meeting moves
or is cancelled, the transactional schedule planner walks dependent meetings,
propagates feasible schedule changes, blocks invalid descendants, and records
schedule history. After commit, the Monolith sends calendar and notification
effects; external service failures do not roll back meeting or dependency data.

## Database and local deployment

`project/data/migrations/005_phase3_infrastructure.sql` adds authentication
users, Google sync metadata, and notification records.
[`project/docker-compose.yml`](../docker-compose.yml) initializes the base schema,
all migrations, and sample data in order. PostgreSQL uses a named persistent
volume and a health check; backend services retry database connection until it
is ready.

From the `project` folder, start the complete stack with:

```sh
docker compose up --build
```

The default Compose credentials and JWT secret are for local development only.
Supply production secrets through the environment and configure Google,
SMTP, and LLM variables as needed. Local notification mock mode defaults to
enabled so the stack can be graded without SMTP credentials.
