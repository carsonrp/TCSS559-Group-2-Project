# TCSS559 Group 2: MeetingLoop

Meeting lifecycle management application. See [project/README.md](project/README.md)
for setup and [the Phase III architecture](project/docs/phase3-architecture.md)
for service responsibilities, authentication, synchronization, and fallback
behavior. [Deployment instructions](docs/deployment.md) cover Docker Compose,
local Kubernetes, and Calendar Service deployment to Cloud Run.

## After the Dec 11 submission

The graded submission is tagged [`submitted-2026-12-11`](https://github.com/carsonrp/TCSS559-Group-2-Project/tree/submitted-2026-12-11). Everything below was added afterwards, and each commit message says so.

- Meeting panel: dependencies (add an earlier meeting with a minimum gap, see the meetings waiting on this one) and readiness with its reasons
- Requirements: mark an action item or a document as required before a meeting
- Action items: add by hand, edit owner and due date
- Meetings: edit title, time and description; cancel, restore and delete; add and remove attendees
- New meeting form: live conflict check
- Backend: deleting a meeting that others depend on returns 409 instead of a database error
- Sample data: seeded meetings moved into Pacific working hours

Walkthrough of the full user flow in the app: https://drive.google.com/drive/folders/1hOoRur4G_8UA6NbMzbjW3Yjt7zb-1N4R?usp=sharing

Start the full local stack from the `project` folder, where
`docker-compose.yml` lives (Compose reads `.env` from that folder):

```sh
cd project
cp ../.env.example .env
docker compose up --build
```

Then open the app at http://localhost:8080 (set `FRONTEND_PORT` in
`project/.env` to change the port). The frontend is served by nginx, which also proxies `/api/`
to the Monolith.
