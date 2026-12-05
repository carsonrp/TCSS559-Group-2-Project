# Insights Service

The Insights Service computes statistics about meetings. It runs as its own
Express process (port 3050 by default). It owns no tables: it reads the Meeting
Management tables (`meetings`, `meeting_attendees`, `users`) in the shared
PostgreSQL database with read-only queries and never writes to them.

Its layers are Route -> Controller -> Service -> Repository. `insightCalculations.js`
holds the rules as pure functions, so they can be unit tested without a database.

## How it is reached

Clients keep calling the Monolith at `/api/insights/...` with their JWT. The
Monolith checks the token, then forwards the request to this service at
`INSIGHTS_SERVICE_URL` (see `src/modules/insights/index.js` in the Monolith).
The service's status code and JSON body are passed back unchanged. If the
service is unreachable or `INSIGHTS_SERVICE_URL` is not set, the Monolith
returns `503 INSIGHTS_SERVICE_UNAVAILABLE`. The service does no authentication
of its own, so it should only be reachable on the internal network.

## Running it

From `project/code/services/insights-service`:

```bash
npm ci
npm start
curl http://localhost:3050/health
```

It reads `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` and `PORT`
from the environment, or from `project/code/.env` when started from this folder.
It retries the database connection before it starts listening. In Docker Compose
it runs as `insights-service`.

## Endpoints

| Method | Service path | Public Monolith path | Returns |
| --- | --- | --- | --- |
| GET | `/health` | | `{ "status": "ok" }` |
| GET | `/insights/summary?start=&end=&tz=` | `/api/insights/summary?start=&end=&tz=` | Totals, status breakdown, person-hours by department, per-person load, and meetings outside someone's working hours, for meetings overlapping the range (both bounds optional) |
| GET | `/insights/stream?start=&end=&tz=` | `/api/insights/stream?start=&end=&tz=` | The summary as Server-Sent Events, pushed again when the data changes |
| GET | `/insights/meetings/:id` | `/api/insights/meetings/:id` | One meeting's duration, participants with local times, time zones, who is outside working hours, and who is double-booked |

## Live updates (Server-Sent Events)

`GET /insights/stream?start=&end=&tz=` (public path `/api/insights/stream`)
answers with `text/event-stream`. It takes the same parameters as `/summary`.

- On connect it sends `retry: 5000`, then an `event: summary` with
  `{ "data": <summary> }`.
- While any client is connected, one watcher checks a read-only md5
  fingerprint of `meetings`, `meeting_attendees` and `users` every
  `INSIGHTS_POLL_MS` (default 3000 ms). When the fingerprint changes, the summary
  is recomputed once per distinct range and sent only to clients whose summary
  actually changed.
- A `: ping` comment goes out every `INSIGHTS_HEARTBEAT_MS` (default 15000 ms),
  so proxies keep the connection open. The watcher stops when the last client
  disconnects.
- Invalid parameters return the usual 422 JSON error, and no stream is opened.
- If a recompute fails, the stream sends `event: error` with a `message` and
  stays open.

Polling a fingerprint keeps the service read-only. Postgres LISTEN/NOTIFY
would need triggers on tables this service doesn't own.

The Monolith checks the JWT and pipes the stream through without buffering.
nginx turns proxy buffering off for this one path. Browsers can't send an
`Authorization` header with `EventSource`, so the frontend reads the stream
with `fetch` (`frontend/src/api/insightsStream.ts`).

## Daily series

`tz` (an IANA zone such as `America/Los_Angeles`; unknown values fall back to
`UTC`) sets which calendar days the summary's `by_day` array uses. There is one
entry per day in the range, zero-filled: `{ date, meetings, meeting_hours,
person_hours }`. A meeting counts on the local day it starts, and cancelled
meetings are left out. `range.time_zone` echoes the zone that was used.

## Rules

- **Participants** are the organizer plus every attendee.
- **Person-hours** = meeting length x number of participants.
- **Cancelled meetings** appear in the status breakdown only; they are left out of hours, people and working-hours figures.
- **Working hours** use each user's `timezone`, `working_hours_start` and `working_hours_end`. Working days are Monday to Friday. A meeting is outside working hours if, in that person's time zone, it falls on a weekend, starts before their day starts, or ends after it ends.
- **Double-booked** means another non-cancelled meeting overlaps in time and shares a participant.

Action item statistics (open, done, overdue, completion rate) will be added once
the Action Item and Dependency module provides its tables.
