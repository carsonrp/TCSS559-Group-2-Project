# MeetingLoop

MeetingLoop is a meeting lifecycle management application: meetings, attendees and availability, dependencies between meetings, action items, and a readiness check that decides whether a meeting can proceed. Phase III keeps meeting and dependency workflows in a Node.js/Express modular monolith while deploying calendar, notification, GraphQL, and AI capabilities as services. See [the Phase III architecture](docs/phase3-architecture.md) for responsibilities, request paths, auth, and fallback rules.

## Folder layout

```text
project/
├── README.md        this file
├── code/
│   ├── src/modules/auth/             JWT authentication
│   ├── src/modules/meetings/         Meeting management
│   ├── src/modules/action-items-dependencies/
│   └── services/
│       ├── calendar-service/         Google Calendar sync and availability
│       ├── notification-service/     SMTP and mock notifications
│       ├── insights-service/         Meeting statistics (read-only)
│       ├── graphql-service/          GraphQL API for meetings and insights
│       ├── ops-service/              Service analytics (Prometheus + Grafana config)
│       ├── mcp-server/               MCP server for AI apps (stdio, read-only tools)
│       └── ai-service/               AI chains (notes to action items, meeting preparation)
├── data/            database schema, migrations, and sample data
├── tests/           Postman collections
├── deploy/          Dockerfile, Dockerfile.dockerignore, render.yaml
├── frontend/        React client, Dockerfile and nginx.conf (see frontend/README.md)
└── docs/            UML diagrams and phase3-architecture.md
```

Backend modules (`code/src/modules/`):

| Module | Folder | Endpoints |
| --- | --- | --- |
| Meeting Management | `meetings/`, `users/` | Meetings CRUD, attendees, availability, conflict check, meeting insights, users list |
| Action Item and Dependency Management | `action-items-dependencies/` | Dependencies, readiness, action items, prerequisites |
| Authentication | `auth/` | Login, JWT creation, and bearer-token validation |
| Insights Service | `services/insights-service/` | Meeting summary and per-meeting insights, reached through the Monolith's `/api/insights` proxy |
| Notification Service | `services/notification-service/` | SMTP/mock delivery and notification persistence |
| Calendar Service | `services/calendar-service/` | Local event CRUD, Google Calendar synchronization, and common-availability slots |
| GraphQL Service | `services/graphql-service/` | Authenticated read API over the REST services; schema in `src/schema.graphql` (meetings and their relations, users, availability, action items, insights) |
| ops-service | `services/ops-service/` | Service analytics: Prometheus collects every service's `/metrics`; Grafana dashboard and the frontend Ops tab (`/api/ops`) |
| MCP server | `services/mcp-server/` | Lets MCP clients (AI apps, IDE assistants) read meetings, readiness, dependencies and action items, check slots, and run the AI chains; runs locally over stdio, read-only |
| AI Service | `services/ai-service/` | Two LLM chains over MeetingLoop data, with mock mode (see `services/ai-service/README.md`) |

The APIs are documented as OpenAPI 3.0 files in `code/docs/`: `meeting-management.openapi.yaml`, `meeting-insights.openapi.yaml`, `action-items-dependencies.openapi.yaml`, `calendar-service-openapi.yaml`, `dependency-enforcement-openapi.yaml`, and `notification-service-openapi.yaml`.

The GraphQL and AI APIs are also described in `code/docs/phase3-services.openapi.yaml`.

With Docker Compose running, all of these specs are browsable in Swagger UI at
http://localhost:8081 (the `api-docs` service; port `API_DOCS_PORT`). Choose a
spec from the dropdown at the top. To try requests, sign in with
`POST /api/auth/login` (Meeting management), copy the `token`, and paste it
into **Authorize**. "Try it out" calls the services from the browser, so it
works for the Monolith, GraphQL and AI APIs, which allow cross-origin requests;
the Calendar and Notification services do not, so call those with curl.

## Prerequisites

- Node.js 22+ and npm 10+
- Docker Engine with Docker Compose v2 (for the complete stack)
- PostgreSQL 14+ for a local, non-container run

## 1. Install and configure

```bash
cd project/code
npm install
cp .env.example .env
```

For running a service directly outside Compose, also run `npm ci` in that
service's directory under `code/services/`.

Edit `.env` and set `DB_PASSWORD` (and the other values if your PostgreSQL setup differs). Never commit `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | 3000 | API port |
| `DB_HOST`, `DB_PORT` | localhost, 5432 | PostgreSQL location |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | meetingloop, postgres, (empty) | PostgreSQL database and credentials |
| `NODE_ENV` | development | Environment name |
| `JWT_SECRET` | (required for login) | Secret used to sign and verify JWTs |
| `JWT_EXPIRATION` | `1d` | JWT lifetime accepted by jsonwebtoken |
| `CALENDAR_SERVICE_URL` | `http://localhost:3010` | Calendar Service base URL |
| `NOTIFICATION_SERVICE_URL` | `http://localhost:3020` | Notification Service base URL |
| `INSIGHTS_SERVICE_URL` | `http://localhost:3050` | Insights Service base URL (`/api/insights` returns 503 if unset) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_CALENDAR_ID` | (empty) | Google Calendar OAuth and target calendar |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | (empty) | Notification Service SMTP transport |
| `NOTIFICATION_MOCK_MODE` | `true` | Log and persist notifications without sending email |
| `LLM_API_URL`, `LLM_API_KEY`, `LLM_MODEL` | (empty) | OpenAI-compatible endpoint for the AI Service |

## 2. Set up the database

From `project/code`, create the database and run the scripts in this order:

```bash
psql -U postgres -c "CREATE DATABASE meetingloop"
psql -U postgres -d meetingloop -f ../data/schema.sql
psql -U postgres -d meetingloop -f ../data/migrations/001_user_availability.sql
psql -U postgres -d meetingloop -f ../data/migrations/002_action_items_dependencies.sql
psql -U postgres -d meetingloop -f ../data/migrations/003_calendar_events.sql
psql -U postgres -d meetingloop -f ../data/migrations/004_meeting_schedule_changes.sql
psql -U postgres -d meetingloop -f ../data/migrations/005_phase3_infrastructure.sql
psql -U postgres -d meetingloop -f ../data/seed.sql
psql -U postgres -d meetingloop -f ../data/seed_action_items_dependencies.sql
psql -U postgres -d meetingloop -f ../data/seed_auth.sql
```

| File | Creates |
| --- | --- |
| `schema.sql` | users, meetings, meeting_attendees |
| `migrations/001_user_availability.sql` | user_availability |
| `migrations/002_action_items_dependencies.sql` | meeting_dependencies, action_items, prerequisites |
| `migrations/003_calendar_events.sql` | Calendar Service events |
| `migrations/004_meeting_schedule_changes.sql` | Transactional dependency schedule history |
| `migrations/005_phase3_infrastructure.sql` | `users_auth`, Google sync fields, and `notification_records` |
| `seed.sql` | 10 users, 15 meetings, and their attendees |
| `seed_action_items_dependencies.sql` | 3 dependencies, 5 action items, 7 prerequisites |
| `seed_auth.sql` | Local-only sample administrator account for Postman collections |

The sample data covers each readiness outcome. With `as_of=2026-11-09T00:00:00Z`, meeting 11 is `ready`, 13 is `at_risk`, 15 is `not_ready` (overdue item), and 6 is `not_ready` (dependency order broken).

To reset, run `DROP DATABASE meetingloop` (with the server stopped) and repeat the steps above.

Create a password-hashed login account after applying migrations:

```bash
cd project/code
npm run create-user -- admin@example.com Password123 admin
```

Choose a strong password outside local grading environments. No default
credentials are inserted by local SQL setup. The root Compose development stack
seeds `admin@example.com` (role `admin`) and `user@example.com` (role `user`),
both with password `Password123`; change them immediately and never use these
sample credentials outside local development.

Roles: `admin` can use everything. Any other role (`user`) can use meetings,
availability, dependencies and action items, but gets 403 from `/api/insights`
and `/api/ops` (and from GraphQL insights queries), and the frontend hides the
Insights, Ops and GraphiQL tabs. The seed only runs when the database volume is
first created; on an existing volume, add the regular user with
`npm run create-user -- user@example.com Password123 user`.

## 3. Run the backend

```bash
cd project/code
npm start
curl http://localhost:3000/health
```

`npm run dev` starts it in watch mode.
The backend retries PostgreSQL connections before listening. Login uses
`POST /api/auth/login`; send its bearer token to meeting, insights, dependency,
and action-item endpoints.

## 4. Test

Unit tests (no database needed), from `project/code`:

```bash
npm test
```

## Meeting Insights API

Insights run in the standalone Insights Service (`code/services/insights-service`).
The Monolith authenticates the caller and forwards these paths to it. For a
non-Compose run, start that service as well (`npm ci && npm start` in its
folder) and set `INSIGHTS_SERVICE_URL`:

- `GET /api/insights/summary?start=<ISO-8601>&end=<ISO-8601>&tz=<IANA zone>` returns statistics for meetings overlapping the date range, including a zero-filled `by_day` series in `tz`.
- `GET /api/insights/stream?start=&end=&tz=` returns the same summary as Server-Sent Events, and pushes it again whenever meeting data changes. The Insights page uses it to update live.
- `GET /api/insights/meetings/:id` returns attendee counts, department participation, and attendee details for one meeting.

Summary attendee, unique-person, department, and ranking metrics are based on
`meeting_attendees` assignments; organizers count only when they are also listed
as attendees. Missing departments are grouped as `Unassigned`. See
`code/docs/meeting-insights.openapi.yaml` for the response schemas and examples.

API tests with the Postman collections, against a freshly seeded database and a running server. Import them into Postman, or run them with Newman from `project/code`:

```bash
npx newman run ../tests/postman/ActionItemsDependencies.postman_collection.json
npx newman run ../tests/postman/MeetingLoop.postman_collection.json
```

Reset the database between runs, since both collections create and change data. The collections use a `baseUrl` variable, set to `http://localhost:3000`.

## 5. Docker Compose

From this `project` folder, where `docker-compose.yml` lives, build and start
PostgreSQL and every service. Compose reads `.env` from this folder; the
template is `.env.example` in the repository root:

```sh
cp ../.env.example .env
docker compose up --build
```

The stack exposes the Monolith at `:3000`, Calendar at `:3010`, Notification
at `:3020`, GraphQL at `:3030`, AI at `:3040`, Insights at `:3050`,
Grafana at `:3100`, API docs (Swagger UI) at `:8081`, and the
React frontend at `:8080` (override with `FRONTEND_PORT`).

The `frontend` container is a two-stage build (`frontend/Dockerfile`): Node
builds the React app, then nginx serves the static files using
`frontend/nginx.conf`. The app is built with `REACT_APP_API_URL=/`, so the
browser sends API calls to the same origin and nginx proxies `/api/` to the
Monolith. No CORS setup is needed. Rebuild the image
(`docker compose up --build frontend`) after frontend changes. PostgreSQL initializes the
schema, migrations, and sample data on first startup and persists it in a named
volume. Its health check gates all database-backed services; each backend also
retries database connections. The default local JWT and database values are
development-only. Set `NOTIFICATION_MOCK_MODE=false` and SMTP credentials to
exercise email delivery; configure Google and LLM variables to enable those
external integrations.

## 6. Local Kubernetes deployment

Docker Desktop Kubernetes runs its own containerd image store; images listed
by `docker images` are not automatically available to its `kind` node. This
cluster is in `kind` mode, with cluster name `desktop` and node
`desktop-control-plane`. Install the `kind` CLI if needed with
`winget install Kubernetes.kind --exact`, rebuild if needed with
`docker compose build`, then load all five Compose images into that cluster:

```powershell
docker ps -a --filter "label=io.x-k8s.kind.cluster"
kind load docker-image --name desktop `
  tcss559-group-2-project-monolith:latest `
  tcss559-group-2-project-calendar-service:latest `
  tcss559-group-2-project-notification-service:latest `
  tcss559-group-2-project-graphql-service:latest `
  tcss559-group-2-project-ai-service:latest

$node = (kind get nodes --name desktop | Select-Object -First 1).Trim()
docker exec $node crictl images
docker exec $node crictl images | Select-String 'tcss559-group-2-project-(monolith|calendar-service|notification-service|graphql-service|ai-service)'
```

The five application manifests use `imagePullPolicy: Never` and matching local
image names, so Kubernetes won't attempt a registry pull. To recover failed
application image pulls without touching PostgreSQL:

```powershell
kubectl delete deployment monolith calendar-service notification-service graphql-service ai-service -n meetingloop --ignore-not-found=true
kubectl apply -f deployment/kubernetes/monolith-deployment.yaml
kubectl apply -f deployment/kubernetes/calendar-deployment.yaml
kubectl apply -f deployment/kubernetes/notification-deployment.yaml
kubectl apply -f deployment/kubernetes/graphql-deployment.yaml
kubectl apply -f deployment/kubernetes/ai-deployment.yaml
kubectl rollout status deployment/monolith -n meetingloop --timeout=180s
kubectl rollout status deployment/calendar-service -n meetingloop --timeout=180s
kubectl rollout status deployment/notification-service -n meetingloop --timeout=180s
kubectl rollout status deployment/graphql-service -n meetingloop --timeout=180s
kubectl rollout status deployment/ai-service -n meetingloop --timeout=180s
kubectl get deployments -n meetingloop
kubectl get pods -n meetingloop -o wide
```

Wait for the five application deployments to become Available and their Pods
to report Running. See [`docs/deployment.md`](../docs/deployment.md) for
rollout status commands, health checks, and database initialization.

## 7. Render deployment

`deploy/render.yaml` describes the web service. In Render, create a Web Service from this repository with root directory `project/code`, build command `npm install`, start command `npm start`, and the environment variables from `.env.example`, pointing `DB_*` at a hosted PostgreSQL database initialized with the scripts in `project/data`.

## Current implementation

Completed:

- Meeting Management: meeting create, read, update, delete, and list (paging or date range); attendees; user availability; attendee conflict detection; common availability; users list.
- Action Item and Dependency Management: dependencies with cycle and minimum-gap checks, readiness check, action items with a status lifecycle, prerequisites.
- Backend dependency enforcement with recursive transactional schedule propagation, blocking, cycle detection, and schedule history.
- JWT authentication and user account management with bcrypt password hashes.
- Google Calendar retries, local event persistence, and failed-sync fallback.
- Standalone SMTP/mock Notification Service with persisted delivery records.
- GraphQL Service for meeting and Meeting Insights reads (used by the frontend, with a GraphiQL tab), configurable LLM adapter, and health endpoints for every service.
- New meeting from audio: record or upload a voice note, transcribe it (AI Service, Groq Whisper), turn it into a draft, review it in the New meeting form.
- MCP server (`services/mcp-server`): MeetingLoop's read-only tools and AI chains for MCP clients.
- AI features in the meeting details panel: an AI briefing with a confirmed reschedule, and meeting notes to proposed action items (AI Service).
- ops-service: `/metrics` on every service, Prometheus, a Grafana dashboard, and an Ops tab in the frontend.
- PostgreSQL schema, migrations, sample data, tests, OpenAPI specifications, and root Compose deployment.

## Authentication and service calls

`POST /api/auth/login` accepts an email and password and returns a JWT and public
user record. `POST /notifications` belongs to the standalone Notification
Service; the Monolith forwards lifecycle notifications there. GraphQL forwards
the caller's JWT to the Monolith for meeting and insights reads. The AI service sends configured prompts to
the LLM endpoint. Google Calendar outages leave local event data and meeting
records durable, with `sync_status=failed`.

## Conventions

- JSON with snake_case fields. Success: `{ "data": ... }`. Errors: `{ "error": { "code", "message", "details" } }`.
- Validation errors return 422; conflicts and rule violations return 409; unknown resources return 404.
- All SQL is parameterized. Code follows Route, Controller, Service, Repository layers.
