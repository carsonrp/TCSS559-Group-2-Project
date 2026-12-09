# TCSS559 Group 2: MeetingLoop

Meeting lifecycle management application. See [project/README.md](project/README.md)
for setup and [the Phase III architecture](project/docs/phase3-architecture.md)
for service responsibilities, authentication, synchronization, and fallback
behavior. [Deployment instructions](docs/deployment.md) cover Docker Compose,
local Kubernetes, and Calendar Service deployment to Cloud Run.

Start the full local stack from this repository root:

```sh
cp .env.example .env
docker compose up --build
```
