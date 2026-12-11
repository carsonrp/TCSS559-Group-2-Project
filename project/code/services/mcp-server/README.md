# MeetingLoop MCP server

An [MCP](https://modelcontextprotocol.io) server that lets AI apps (AI desktop
apps, IDE assistants, agents) work with MeetingLoop: look up meetings,
readiness, dependencies and action items, check a time slot, and run the AI
Service's two chains.

It runs locally over **stdio**: the MCP client starts it as a subprocess. It is
**read-only**: no tool changes data. `suggest_action_items` and
`prepare_meeting` only propose; the user saves action items or moves a meeting
in the MeetingLoop app, where the Monolith applies its rules.

```
MCP client ──stdio──> mcp-server ──HTTP + user's JWT──> Monolith (:3000)
                                  └─────────────────> AI Service (:3040) ──> Monolith
```

Every call carries the configured user's JWT, so the server can read only what
that user can read in the app (for example, insights are admin-only).

## Tools

| Tool | What it does | Calls |
| --- | --- | --- |
| `list_meetings` | Meetings in a range (default: next 7 days) | `GET /api/meetings?start=&end=` |
| `get_meeting` | Meeting with organizer and attendees | `GET /api/meetings/:id` |
| `get_readiness` | Ready / at risk / not ready, with prerequisites | `GET /api/meetings/:id/readiness` |
| `get_dependencies` | Upstream and downstream meetings | `GET /api/meetings/:id/dependencies` |
| `list_action_items` | Action items of a meeting, optional status filter | `GET /api/action-items?meeting_id=&status=` |
| `check_slot` | Whether a new time is free for every participant | `GET /api/meetings/validate` |
| `get_meeting_insights` | Person-hours, working hours, double-bookings (admin) | `GET /api/insights/meetings/:id` |
| `suggest_action_items` | AI: action items proposed from notes, not saved | AI Service `POST /chains/action-items` (`save: false`) |
| `prepare_meeting` | AI: briefing, blockers, suggested actions, maybe a new time | AI Service `POST /chains/meeting-prep` |

All tools are marked `readOnlyHint`. The two AI tools are also marked
`openWorldHint`, because they call an external language model.

**Prompt:** `prepare_for_meeting` (argument `meeting_id`) asks for a briefing
using the tools above.

**Errors** come back as tool errors the model can explain, e.g.
`MeetingLoop error 404 MEETING_NOT_FOUND: ...` or a 403 with a note that
insights are admin-only. Bad arguments (an invalid date, a negative id) are
rejected before any MeetingLoop call.

## Setup

Requires Node.js 20 or later and a running MeetingLoop (for example
`docker compose up` in `project/`).

```bash
cd project/code/services/mcp-server
npm ci
npm run build      # TypeScript -> build/
npm test           # builds, then runs the protocol tests in tests/
```

## Configuration (environment variables)

| Variable | Default | Purpose |
| --- | --- | --- |
| `MEETINGLOOP_API_URL` | `http://localhost:3000` | Monolith |
| `MEETINGLOOP_AI_URL` | `http://localhost:3040` | AI Service |
| `MEETINGLOOP_EMAIL`, `MEETINGLOOP_PASSWORD` | | Sign in, and sign in again when the token expires (recommended) |
| `MEETINGLOOP_TOKEN` | | Or a JWT from `POST /api/auth/login` (expires after `JWT_EXPIRATION`, 1 day by default) |
| `MEETINGLOOP_TIMEOUT_MS` | `10000` | Monolith call timeout |
| `MEETINGLOOP_AI_TIMEOUT_MS` | `120000` | AI Service call timeout (live runs can take a minute) |

Use a regular (`user`) account unless the assistant needs insights.

## Adding it to an MCP client

Most MCP clients take a JSON entry like this (the file and menu differ per
app; desktop apps usually have it under their developer or MCP settings). Use
the absolute path to `build/index.js`; on Windows, double the backslashes.

```json
{
  "mcpServers": {
    "meetingloop": {
      "command": "node",
      "args": ["C:\\Project\\Projects2026\\School\\au26_services\\group2\\TCSS559-Group-2-Project\\project\\code\\services\\mcp-server\\build\\index.js"],
      "env": {
        "MEETINGLOOP_API_URL": "http://localhost:3000",
        "MEETINGLOOP_AI_URL": "http://localhost:3040",
        "MEETINGLOOP_EMAIL": "user@example.com",
        "MEETINGLOOP_PASSWORD": "Password123"
      }
    }
  }
}
```

Restart the client, then ask, for example: "What is blocking meeting 15?" or
"Turn these notes into action items for meeting 11: ...".

To try it without an AI app, the MCP Inspector lists the tools and lets you
call them: `npx @modelcontextprotocol/inspector node build/index.js` (set the
environment variables first).

## Code

| File | Purpose |
| --- | --- |
| `src/index.ts` | Entry point: reads the environment, connects over stdio (logs go to stderr) |
| `src/server.ts` | Tools, prompt and server instructions (`createServer`) |
| `src/client.ts` | MeetingLoop HTTP client: sign-in, re-sign-in on 401, timeouts, errors |
| `tests/server.test.mjs` | Protocol tests: SDK client over in-memory and stdio transports against fake MeetingLoop servers |

## Security notes

- Credentials come only from the environment, as the MCP spec asks for stdio
  servers. Keep them out of shared config files where possible.
- Meeting text is written by users. The server instructions tell the model to
  treat it as data, and no tool can change anything, so a malicious note can at
  most mislead the answer, not alter MeetingLoop.
- Not exposed over HTTP. A remote (Streamable HTTP) version would need OAuth
  in front of MeetingLoop's login, per the MCP authorization spec.
