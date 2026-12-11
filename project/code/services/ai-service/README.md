# AI Service

Port 3040. Owner: Rohan. API spec: `project/code/docs/ai-service.openapi.yaml`.

Both chains call the monolith with the caller's JWT (`Authorization: Bearer <token>` from `POST /api/auth/login`), so the monolith still decides what each user can read or change.

## Chain 1: meeting notes to proposed action items

`POST /chains/action-items`

```json
{ "meeting_id": 11, "notes": "Daniel will send the roadmap summary after the call.", "save": true }
```

1. Reads the meeting and its participants from the monolith.
2. Asks the LLM for JSON items: description, owner_id, due_date, evidence_quote.
3. Rejects any item whose owner is not a participant, whose quote is not in the notes word for word, or whose date is not ISO 8601.
4. Saves each remaining item through `POST /api/meetings/:id/action-items` with `origin: ai`. The monolith stores them as `proposed` until a user confirms them.

With `"save": false` it returns the checked items without saving them. Returns 201 with `{ data: { mode, meeting_id, saved, created, rejected } }`.

## Chain 2: meeting preparation assistant

`POST /chains/meeting-prep`

```json
{ "meeting_id": 15, "question": "Is this meeting ready to go ahead?" }
```

1. The LLM calls read-only tools for up to six rounds: `get_meeting`, `get_readiness`, `get_dependencies`, `list_action_items`, `check_slot`.
2. It answers in JSON: a summary, blockers, suggested actions, and an optional new time.
3. The service checks the answer. Blockers must match the meeting's real readiness prerequisites. A new time must be valid, in the future and free for every participant. Anything that fails goes to `rejected`.
4. A valid new time comes back as `reschedule_proposal` with `requires_confirmation: true`. The service never changes the meeting. After the user confirms, the client sends `confirm_with` (`PUT /api/meetings/:id`) to the monolith, which applies its own schedule and dependency rules.

Returns 200 with `{ data: { mode, meeting_id, briefing, reschedule_proposal, tool_calls, rejected } }`.

## Audio to meeting

Two endpoints turn a voice note into a meeting draft. Neither creates anything.

`POST /transcribe`: the body is the raw audio file with its MIME type as
`Content-Type` (`audio/webm`, `audio/ogg`, `audio/mp4`, `audio/x-m4a`, `audio/mpeg`,
`audio/wav`, `audio/flac`), at most 25 MB; optional `?language=en`. The caller's JWT is
checked with the monolith first, so only signed-in users can use the paid transcription
API. Returns `{ data: { mode, text, language, duration_seconds, request_id, steps } }`.

`POST /chains/meeting-draft` with `{ "text": "...", "time_zone": "America/Los_Angeles" }`:

1. Reads the users from the monolith.
2. Live: asks the LLM for JSON (title, description, start/end or duration, organizer,
   attendees, names it could not match). Mock: rules find user names, "today",
   "tomorrow", weekdays, "Dec 15", times like "10 am" or "at 14:30", and "for 45 minutes".
3. Checks the draft: organizer and attendees must be real users (others go to `rejected`),
   times must be valid; a missing start, organizer or attendees, a start in the past, or a
   default length comes back as a warning. Length defaults to 1 hour and is capped at 8.
4. Checks the time with `GET /api/meetings/validate` and warns about clashes.

Returns `{ data: { mode, time_zone, draft, unmatched_people, warnings, conflicts, rejected,
request_id, steps } }`. The frontend opens its "New meeting" form prefilled with the draft;
the user creates the meeting with `POST /api/meetings`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `STT_API_URL` | derived from `LLM_API_URL` (`.../chat/completions` -> `.../audio/transcriptions`) | OpenAI-compatible transcription endpoint |
| `STT_API_KEY` | `LLM_API_KEY` | Key for it |
| `STT_MODEL` | `whisper-large-v3-turbo` | Whisper model |
| `STT_TIMEOUT_MS` | `60000` | Transcription timeout (one retry) |
| `STT_MOCK_DELAY_MS` | `800` | Mock mode only: how long a canned transcription takes |

Without a key (or with `AI_MOCK=true`) transcription runs in mock mode: no audio leaves the
service, and after a short delay (`STT_MOCK_DELAY_MS`, default 800) it returns one of seven
canned voice notes in Whisper's style. They name the seeded users, so the draft step finds
real attendees, and the speaker ("Hi, this is Sofia") becomes the organizer. The note is
picked from the audio bytes, so the same recording always gives the same transcript and
different recordings vary. One note has no specific time, to show the draft's warnings. The
canned notes are `MOCK_TRANSCRIPTS` in `src/stt/client.js`; `duration_seconds` is estimated
from the text at a normal speaking pace and `language` is `english`. `GET /health` reports `stt_mode`. Metrics: `ai_stt_requests_total`,
`ai_stt_latency_seconds`, `ai_stt_audio_seconds_total`, and chain runs for `transcribe`
and `meeting_draft` in `ai_chain_requests_total`.

## Frontend

The meeting details panel uses both chains (`frontend/src/AI/`, `frontend/src/api/ai.ts`).
In Docker, nginx proxies `/ai/` to this service with a 120 s timeout.
The frontend runs chain 1 with `"save": false`, then saves the items the user selects
through the monolith. It applies a `reschedule_proposal` only after the user confirms,
by sending its times to `PUT /api/meetings/:id`. The calendar's **From audio** button uses
`/transcribe` and `/chains/meeting-draft` (`frontend/src/AI/AudioMeetingDialog.tsx`); nginx
allows 26 MB request bodies on `/ai/` for the audio.

## Errors

401 without a token; 422 for a bad body; 404 for an unknown meeting; 502 `MONOLITH_UNAVAILABLE`; 503 `LLM_UNAVAILABLE` when the LLM fails twice or does not finish with valid JSON (nothing is saved). For audio: 413 `AUDIO_TOO_LARGE`, 415 `UNSUPPORTED_AUDIO`, 503 `STT_UNAVAILABLE`.

## Modes

| Setting | Mode |
| --- | --- |
| `AI_MOCK=true`, or any of `LLM_API_URL`, `LLM_API_KEY`, `LLM_MODEL` missing | `mock`: no LLM call. Chain 1 turns each sentence that names a participant and says "will" into an item. Chain 2 runs a fixed plan with the same tools. Validation and monolith calls are real. |
| All three LLM settings present | `live`: OpenAI-compatible chat completions with tool calling (we use Groq, `openai/gpt-oss-120b`), 15 s timeout (`LLM_TIMEOUT_MS`), one retry |

`GET /health` reports the current mode, and the startup line names any missing LLM setting.

Put the LLM settings in either `project/.env` (read by Docker Compose) or `project/code/.env`; the service reads both. Both files are ignored by Git. The port is `AI_PORT` (default 3040), so the monolith's `PORT` does not affect it.

## Run and test

```bash
npm ci
MONOLITH_URL=http://localhost:3000 npm start
npm test
```

## Logs and metrics

Each chain step (monolith call, LLM call with token counts, tool call) is logged as a JSON line and returned in the response's `steps`, with a `request_id`. `GET /metrics` exposes AI usage for Prometheus: chain runs by mode and result, LLM latency, tokens and tool calls. Details: `project/docs/ai-compositions.md`.

## Kubernetes

`deployment/kubernetes/ai-deployment.yaml` has the Deployment. Create the key as a Secret first:

```bash
kubectl create secret generic ai-service-llm -n meetingloop --from-literal=LLM_API_KEY=<your key>
```

Without the Secret the pod runs in mock mode.
