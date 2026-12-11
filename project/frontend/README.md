# MeetingLoop Frontend

## Running locally

`npm start` serves the app at http://localhost:3001 (the port is set in `.env`,
because the backend uses 3000). It calls the API at `REACT_APP_API_URL`.

## Signing in

The app opens on a sign-in screen. It posts to `POST /api/auth/login`, keeps the
returned JWT in `localStorage` (`meetingloop.session`), and sends it as
`Authorization: Bearer <token>` on every API call (`src/api/auth.ts`,
`src/api/meetings.ts`). A 401 from the API, or an expired token, signs the user
out and shows "Your session has expired". With Docker Compose, the local
development accounts are:

| Account | Password | Role | Sees |
| --- | --- | --- | --- |
| `admin@example.com` | `Password123` | `admin` | Calendar, Insights, Ops, GraphiQL |
| `user@example.com` | `Password123` | `user` | Calendar only (no Insights panel in meeting details) |

The tabs follow `user.role` from the login response (`isAdmin` in
`src/api/auth.ts`); the Monolith enforces the same rule with 403 on
`/api/insights` and `/api/ops`. For other setups, create accounts with
`npm run create-user` in `project/code`.

## GraphiQL

The **GraphiQL** tab (shown after signing in) embeds `public/graphiql.html`, a
standalone GraphiQL page loaded from esm.sh, so the browser needs internet access.
It sends queries to the GraphQL Service (`/graphql` in Docker,
`REACT_APP_GRAPHQL_URL` in development) with your current JWT.

It opens with two template tabs: `MeetingDetails` (one meeting with all its
relations) and `InsightsSummary` (the Insights page's query, with variables for
the current week in your time zone). **Reset templates** above the editor
closes all tabs and reopens them. Templates live in `templates()` in
`public/graphiql.html`; bump `STORAGE_VERSION` there when you change them so
existing browsers pick up the new set.

## AI features (meeting details panel)

Every signed-in user sees two sections in a meeting's details panel. Both call
the AI Service (`src/api/ai.ts`; `/ai` through nginx in Docker,
`REACT_APP_AI_URL` in development) with the user's JWT, and both only propose:

- **AI briefing**: **Prepare me** (optionally with a question) runs the
  meeting-prep chain and shows a summary, blockers and suggested actions. If it
  suggests a new time, **Apply new time…** asks for confirmation, then sends
  `PUT /api/meetings/{id}` to the Monolith, which applies its schedule and
  dependency rules. The calendar then refreshes.
- **Action items**: the meeting's action items, with the status changes the
  Monolith allows (Confirm or Reject for AI proposals, Mark done or Drop, Reopen).
  **From meeting notes** runs the action-item chain without saving, lists the
  checked suggestions (and why any were left out), and **Save … as proposed**
  posts the selected ones to `POST /api/meetings/{id}/action-items` with
  `origin: "ai"`. The chain is not run again, so what is saved is what was
  reviewed.

Runs can take up to a minute with a live model and can be cancelled. Results
show **Mock mode** when the AI Service has no LLM configured. A collapsed
**Details** section lists the run's steps and request id (it matches the AI
Service's log lines).

## New meeting from audio

**🎙 From audio** in the calendar toolbar opens a three-step dialog:

1. **Audio**: **Record** (microphone; stops by itself after 10 minutes) or **Upload a
   file** (webm, ogg, m4a/mp4, mp3, wav or flac, up to 25 MB), then **Transcribe**.
2. **Text**: the transcript, editable. You can also type the request without audio.
3. **Meeting draft**: the AI Service turns the text into a draft (title, time in your
   time zone, organizer, attendees matched to MeetingLoop users) and lists warnings such
   as a missing time, names it could not match, or a clash with someone's meeting.

**Review and create…** opens the regular **New meeting** form, prefilled and marked as
filled in by AI. Nothing is created until you click **Create meeting** there. The
microphone needs a secure page (`https://` or `localhost`); browsers ask for permission
the first time.

## Running in Docker

`docker compose up --build` from the `project` folder builds this folder's
`Dockerfile`: Node builds the app, and nginx serves it at http://localhost:8080.
`nginx.conf` proxies `/api/` to the Monolith container, so the image is built
with `REACT_APP_API_URL=/` and makes same-origin API calls.

# Getting Started with Create React App

This project was bootstrapped with [Create React App](https://github.com/facebook/create-react-app).

## Available Scripts

In the project directory, you can run:

### `npm start`

Runs the app in the development mode.\
Open [http://localhost:3000](http://localhost:3000) to view it in the browser.

The page will reload if you make edits.\
You will also see any lint errors in the console.

### `npm test`

Launches the test runner in the interactive watch mode.\
See the section about [running tests](https://facebook.github.io/create-react-app/docs/running-tests) for more information.

### `npm run build`

Builds the app for production to the `build` folder.\
It correctly bundles React in production mode and optimizes the build for the best performance.

The build is minified and the filenames include the hashes.\
Your app is ready to be deployed!

See the section about [deployment](https://facebook.github.io/create-react-app/docs/deployment) for more information.

### `npm run eject`

**Note: this is a one-way operation. Once you `eject`, you can’t go back!**

If you aren’t satisfied with the build tool and configuration choices, you can `eject` at any time. This command will remove the single build dependency from your project.

Instead, it will copy all the configuration files and the transitive dependencies (webpack, Babel, ESLint, etc) right into your project so you have full control over them. All of the commands except `eject` will still work, but they will point to the copied scripts so you can tweak them. At this point you’re on your own.

You don’t have to ever use `eject`. The curated feature set is suitable for small and middle deployments, and you shouldn’t feel obligated to use this feature. However we understand that this tool wouldn’t be useful if you couldn’t customize it when you are ready for it.

## Learn More

You can learn more in the [Create React App documentation](https://facebook.github.io/create-react-app/docs/getting-started).

To learn React, check out the [React documentation](https://reactjs.org/).
