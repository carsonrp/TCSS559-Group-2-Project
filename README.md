# TCSS559 Group 2: MeetingLoop

Meeting lifecycle management application. See [project/README.md](project/README.md)
for setup and [the Phase III architecture](project/docs/phase3-architecture.md)
for service responsibilities, authentication, synchronization, and fallback
behavior. [Deployment instructions](docs/deployment.md) cover Docker Compose,
local Kubernetes, and Calendar Service deployment to Cloud Run.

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
