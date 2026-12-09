# AI Compositions

The AI service (`project/code/services/ai-service`, port 3040) wraps the LLM provider (Groq, `openai/gpt-oss-120b`, OpenAI-compatible chat completions) and runs two chains. The frontend never calls the provider. Both chains call the monolith's REST API with the caller's JWT, so the monolith's authentication and validation apply to everything the AI reads or writes. The AI service has no database of its own.

API spec: `project/code/docs/ai-service.openapi.yaml`.

## Composition 1: meeting notes to proposed action items (fixed chain)

`POST /chains/action-items` with `{ meeting_id, notes, save }`. Our code sets the order:

| Step | Service called | What happens |
| --- | --- | --- |
| 1 | Monolith `GET /api/meetings/:id` | Reads the organizer and attendees. Only they can own an item. |
| 2 | LLM (Groq) | Extracts items as JSON: `{ items: [{ description, owner_id, due_date, evidence_quote }] }`. |
| 3 | AI service validation | Rejects an item if the owner is not a participant, the quote is not in the notes word for word, or the date is not ISO 8601. |
| 4 | Monolith `POST /api/meetings/:id/action-items` | Saves each valid item with `origin: ai`. The monolith stores AI items as `proposed`. |

With `save: false` the chain stops after step 3 and returns the checked items as `proposed`. The frontend uses this to show the items first and save only the ones the user confirms. A saved item stays `proposed` until a user accepts it (`open`) or rejects it with `PATCH /api/action-items/:id`.

## Composition 2: meeting preparation assistant (model-driven chain)

`POST /chains/meeting-prep` with `{ meeting_id, question }`. The model decides which tools to call, for up to six rounds, then answers through the `final_answer` tool.

### Tools

All tools are read-only. The AI service runs each call with the user's JWT and checks the arguments first. A tool name outside this list returns an error to the model.

| Tool | Description | Input schema | Service called |
| --- | --- | --- | --- |
| `get_meeting` | Meeting details: title, time, status, organizer and attendees | `{ meeting_id: integer }` (required) | Monolith `GET /api/meetings/:id` |
| `get_readiness` | Prerequisites of a meeting and which are blocking, at risk or complete | `{ meeting_id: integer }` (required) | Monolith `GET /api/meetings/:id/readiness` |
| `get_dependencies` | Upstream meetings this meeting depends on and downstream meetings that depend on it | `{ meeting_id: integer }` (required) | Monolith `GET /api/meetings/:id/dependencies` |
| `list_action_items` | Action items created in a meeting, with owner, status and due date | `{ meeting_id: integer }` (required) | Monolith `GET /api/action-items?meeting_id=` |
| `check_slot` | Checks whether a new time conflicts with the calendars of the participants of the meeting being prepared | `{ start_time: string, end_time: string }` (ISO 8601, required) | Monolith `GET /api/meetings/validate` |
| `final_answer` | Gives the final briefing | `{ summary, blockers[{title, reason}], suggested_actions[], reschedule? {start_time, end_time, reason} }` | None (ends the loop) |

### Checks before the answer is returned

- Each blocker must match a real readiness prerequisite of the meeting. Others go to `rejected` (`BLOCKER_NOT_IN_READINESS`).
- A proposed time must be valid ISO 8601, in the future, and free for every participant. The AI service checks the slot again itself (`INVALID_TIME`, `TIME_IN_PAST`, `SLOT_CONFLICT`).
- The service never changes the meeting. A valid time comes back as `reschedule_proposal` with `requires_confirmation: true` and the exact request in `confirm_with` (`PUT /api/meetings/:id`). The meeting moves only when the user confirms in the UI.

## Reliability, safety and cost

- **Mock mode:** `AI_MOCK=true`, or any of `LLM_API_URL`, `LLM_API_KEY`, `LLM_MODEL` missing. No provider call. Chain 1 turns each sentence that names a participant and says "will" into an item; chain 2 runs a fixed tool plan. Monolith calls, validation and saving stay real. Every response says `"mode": "live"` or `"mock"`.
- **Timeouts and retries:** 15 s timeout per provider call (`LLM_TIMEOUT_MS`). One retry on timeouts, 5xx and 429; no retry on 400, 401, 403 or 404. After that the chain returns 503 `LLM_UNAVAILABLE` and saves nothing.
- **Invalid output:** chain 1 retries a reply that is not JSON; chain 2 asks once more for `final_answer`; anything that fails the checks is listed in `rejected`.
- **Safety:** system instructions are a separate message from user notes and service data. The model can only call the allowlisted tools; it never chooses URLs or queries. Tool loops stop after six rounds.
- **Secrets:** the provider key comes from `.env` (Compose) or the `ai-service-llm` Kubernetes Secret, never from Git.

## Logs and metrics

Every step of a chain is logged as one JSON line and returned in the response's `steps`:

```json
{ "level": "info", "event": "ai.chain.step", "chain": "meeting_prep", "request_id": "…", "step": "tool.get_readiness", "status": "ok", "latency_ms": 14 }
```

Step names: `monolith.<operation>`, `llm.complete` or `llm.chat` (with `prompt_tokens` and `completion_tokens`), `llm.mock`, and `tool.<name>`. Each run ends with an `ai.chain.done` line with the mode, result and total latency.

`GET /metrics` (Prometheus format, collected by ops-service) exposes:

| Metric | Labels | Meaning |
| --- | --- | --- |
| `ai_chain_requests_total` | `chain`, `mode`, `result` | Chain runs; `result` is `ok`, `llm_unavailable` or `error` |
| `ai_chain_duration_seconds` | `chain` | Chain duration histogram |
| `ai_llm_requests_total` | `result` | Provider calls: `ok`, `rate_limited` or `error` |
| `ai_llm_latency_seconds` | | Provider latency histogram |
| `ai_llm_tokens_total` | `type` | Tokens used: `prompt` or `completion` |
| `ai_tool_calls_total` | `tool`, `result` | Chain 2 tool calls |

The "AI usage" panel on the Service analytics page charts these.
