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

## Frontend

The meeting details panel uses both chains (`frontend/src/AI/`, `frontend/src/api/ai.ts`).
In Docker, nginx proxies `/ai/` to this service with a 120 s timeout.
The frontend runs chain 1 with `"save": false`, then saves the items the user selects
through the monolith. It applies a `reschedule_proposal` only after the user confirms,
by sending its times to `PUT /api/meetings/:id`.

## Errors

401 without a token; 422 for a bad body; 404 for an unknown meeting; 502 `MONOLITH_UNAVAILABLE`; 503 `LLM_UNAVAILABLE` when the LLM fails twice or does not finish with valid JSON (nothing is saved).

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
