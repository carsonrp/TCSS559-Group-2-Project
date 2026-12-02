# AI Service

Port 3040. Owner: Rohan.

## Chain 1: meeting notes to proposed action items

`POST /chains/action-items` with the user's JWT in `Authorization: Bearer <token>`.

```json
{ "meeting_id": 11, "notes": "Daniel will send the roadmap summary after the call.", "save": true }
```

1. Reads the meeting and its participants from the monolith, using the caller's JWT.
2. Asks the LLM for JSON items: description, owner_id, due_date, evidence_quote.
3. Rejects any item whose owner is not a participant, whose quote is not in the notes word for word, or whose date is not ISO 8601.
4. Saves each remaining item through `POST /api/meetings/:id/action-items` with `origin: ai`. The monolith stores them as `proposed` until a user confirms them.

With `"save": false` it returns the checked items without saving them.

Responses: 201 with `{ data: { mode, meeting_id, saved, created, rejected } }`; 401 without a token; 422 for a bad body; 404 for an unknown meeting; 503 `LLM_UNAVAILABLE` when the LLM fails twice (nothing is saved).

## Modes

| Setting | Mode |
| --- | --- |
| `AI_MODE=mock`, or any of `LLM_API_URL`, `LLM_API_KEY`, `LLM_MODEL` missing | `mock`: no LLM call; any sentence that names a participant and says "will" becomes an item |
| All three LLM settings present | `live`: OpenAI-compatible chat completions (we use Groq, `llama-3.3-70b-versatile`), 15 s timeout (`LLM_TIMEOUT_MS`), one retry |

`GET /health` reports the current mode.

## Run and test

```bash
npm ci
MONOLITH_URL=http://localhost:3000 npm start
npm test
```
