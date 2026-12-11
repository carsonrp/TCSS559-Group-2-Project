# MeetingLoop Deployment

MeetingLoop runs as a Docker Compose stack for local development, as six
Kubernetes workloads for a local cluster, and as a standalone Calendar Service
on Google Cloud Run. Each HTTP service exposes `GET /health` returning
`{"status":"ok"}`. Database-backed services wait for PostgreSQL before opening
their HTTP listener; Google Calendar and SMTP integrations can be disabled
without disabling local meeting/calendar workflows.

## Docker Compose

From the `project/` folder (copy `.env.example` to `.env` first):

```powershell
docker compose up --build
```

The stack publishes PostgreSQL on 5432 and services on 3000 (Monolith), 3010
(Calendar), 3020 (Notification), 3030 (GraphQL), and 3040 (AI). PostgreSQL runs
the schema, migrations, and sample data from `project/data` on first startup.
The named database volume preserves state across restarts. Values in the root
Compose defaults are strictly local-development defaults; set secure overrides
in the root `.env` for `DB_PASSWORD` and `JWT_SECRET`, and never commit `.env`.

Optional integration settings can also be supplied through `.env`: Google
Calendar OAuth credentials and `GOOGLE_CALENDAR_ID`; SMTP connection settings
and `SMTP_PASSWORD`; or AI provider configuration. Notification mock mode is
enabled by default.

## Kubernetes local deployment

### Docker Desktop in kubeadm mode (recommended)

In Docker Desktop, open Settings → Kubernetes, enable Kubernetes and choose the
**kubeadm** cluster type. In this mode the cluster uses the images that
`docker compose build` creates, so no image loading is needed and
`imagePullPolicy: Never` finds them.

```bash
cd project
docker compose build
cd ..
kubectl config use-context docker-desktop
kubectl apply -f deployment/kubernetes/namespace.yaml
kubectl create secret generic ai-service-llm -n meetingloop --from-literal=LLM_API_KEY=<your Groq key>
kubectl apply -f deployment/kubernetes/
kubectl get pods -n meetingloop
```

The Secret is optional: without it the AI service runs in mock mode. All ten
pods (PostgreSQL, monolith, Calendar, Notification, Insights, GraphQL, AI,
frontend, Prometheus and Grafana) should reach `Running`. Two Services are
exposed outside the cluster: the frontend at http://localhost:8080 (sign in as
`admin@example.com` / `Password123`) and Grafana at http://localhost:3100.

PostgreSQL loads the schema, migrations and seed data from the `postgres-init`
ConfigMap (`postgres-init-configmap.yaml`) on its first start, the same files
Docker Compose uses. They run only on an empty volume. To reload them, delete
the database and let it start again:

```bash
kubectl delete deployment postgres -n meetingloop
kubectl delete pvc postgres-data -n meetingloop
kubectl apply -f deployment/kubernetes/postgres-deployment.yaml
kubectl rollout restart deployment -n meetingloop
```

If you change files in `project/data`, regenerate the ConfigMap:

```bash
kubectl create configmap postgres-init -n meetingloop --dry-run=client -o yaml \
  --from-file=001_schema.sql=project/data/schema.sql \
  --from-file=002_user_availability.sql=project/data/migrations/001_user_availability.sql \
  --from-file=003_action_items_dependencies.sql=project/data/migrations/002_action_items_dependencies.sql \
  --from-file=004_calendar_events.sql=project/data/migrations/003_calendar_events.sql \
  --from-file=005_meeting_schedule_changes.sql=project/data/migrations/004_meeting_schedule_changes.sql \
  --from-file=006_phase3_infrastructure.sql=project/data/migrations/005_phase3_infrastructure.sql \
  --from-file=007_seed.sql=project/data/seed.sql \
  --from-file=008_seed_dependencies.sql=project/data/seed_action_items_dependencies.sql \
  --from-file=009_seed_auth.sql=project/data/seed_auth.sql \
  > deployment/kubernetes/postgres-init-configmap.yaml
```

### ops-service (Prometheus and Grafana)

The `ops-*.yaml` manifests run the same ops-service as Docker Compose:

- **Prometheus** (`ops-prometheus`) collects `GET /metrics` from every service
  every 15 seconds and keeps 7 days of data on the `ops-prometheus-data`
  volume. Its Service is ClusterIP only, so it has no address outside the
  cluster. The frontend's Ops tab reads it through the Monolith's admin-only
  `/api/ops` (`OPS_PROMETHEUS_URL` in `configmap.yaml`). A NetworkPolicy
  allows only the Monolith and Grafana to connect; Docker Desktop's cluster
  does not enforce NetworkPolicy, but clusters with Calico, Cilium or GKE
  Dataplane V2 do.
- **Grafana** (`ops-grafana`) is at http://localhost:3100 with the
  "MeetingLoop services" dashboard. Anyone can view it; editing needs the
  `admin` login with `GRAFANA_ADMIN_PASSWORD` from `secrets.yaml`.

If the Monolith was running before `OPS_PROMETHEUS_URL` was added, restart it
so it reads the new ConfigMap value:

```bash
kubectl rollout restart deployment monolith -n meetingloop
```

The Prometheus and Grafana ConfigMaps are copies of the files in
`project/code/services/ops-service`. After changing those files, regenerate the
ConfigMaps and restart the two deployments:

```bash
kubectl create configmap ops-prometheus-config -n meetingloop --dry-run=client -o yaml \
  --from-file=prometheus.yml=project/code/services/ops-service/prometheus/prometheus.yml \
  > deployment/kubernetes/ops-prometheus-configmap.yaml
kubectl create configmap ops-grafana-provisioning -n meetingloop --dry-run=client -o yaml \
  --from-file=datasources.yml=project/code/services/ops-service/grafana/provisioning/datasources/prometheus.yml \
  --from-file=dashboards.yml=project/code/services/ops-service/grafana/provisioning/dashboards/dashboards.yml \
  > deployment/kubernetes/ops-grafana-provisioning-configmap.yaml
kubectl create configmap ops-grafana-dashboards -n meetingloop --dry-run=client -o yaml \
  --from-file=meetingloop.json=project/code/services/ops-service/grafana/dashboards/meetingloop.json \
  > deployment/kubernetes/ops-grafana-dashboards-configmap.yaml
kubectl apply -f deployment/kubernetes/
kubectl rollout restart deployment ops-prometheus ops-grafana -n meetingloop
```

### Docker Desktop in kind mode

Docker Desktop runs the Kubernetes node with its own containerd image store.
Images visible to `docker images` are not automatically visible inside that
store. This Docker Desktop cluster is in `kind` mode, so use the `kind` CLI to
load the Compose-built images into its node before applying/restarting the
application Deployments. Docker Desktop supports both `kind` and `kubeadm`
provisioners; the import command below is for this cluster's `kind` mode.

The application deployments use these exact Docker Compose image references:

| Workload | Local image |
| --- | --- |
| Monolith | `tcss559-group-2-project-monolith:latest` |
| Calendar Service | `tcss559-group-2-project-calendar-service:latest` |
| Notification Service | `tcss559-group-2-project-notification-service:latest` |
| GraphQL Service | `tcss559-group-2-project-graphql-service:latest` |
| AI Service | `tcss559-group-2-project-ai-service:latest` |

If needed, install the `kind` CLI and rebuild the images from the repository
root:

```powershell
winget install Kubernetes.kind --exact
docker compose build
```

No retagging is needed: the local Compose tags match the manifest image names.
Load all five into the existing Docker Desktop `kind` cluster (`desktop` is the
cluster name; `desktop-control-plane` is its node). In Docker Desktop's
Kubernetes view, enable **Show system containers (advanced)** so the kind node
is visible through Docker commands. Confirm the node is listed:

```powershell
kind get clusters
docker ps -a --filter "label=io.x-k8s.kind.cluster"
```

Then import the images and verify they appear in containerd:

```powershell
kind load docker-image --name desktop `
  tcss559-group-2-project-monolith:latest `
  tcss559-group-2-project-calendar-service:latest `
  tcss559-group-2-project-notification-service:latest `
  tcss559-group-2-project-graphql-service:latest `
  tcss559-group-2-project-ai-service:latest

$node = (kind get nodes --name desktop | Select-Object -First 1).Trim()
docker exec $node crictl images
docker exec $node crictl images | Select-String 'tcss559-group-2-project-(monolith|calendar-service|notification-service|graphql-service|ai-service)'
```

`crictl images` queries the node's CRI/containerd image store; seeing all five
references there confirms the import. If `kind load` cannot locate the Docker
Desktop node, confirm **Show system containers (advanced)** is enabled and
that `docker ps -a --filter "label=io.x-k8s.kind.cluster"` lists
`desktop-control-plane`.

Each application Deployment specifies `imagePullPolicy: Never`. Kubernetes
will use only images already present in containerd and will not try Docker Hub
or another registry. Import the images before recreating the failed Pods.

The provided Kubernetes Secret manifest contains local-only DB/JWT values and
empty Google/SMTP values; the Google integration is consequently disabled and
notifications use mock mode. Kubernetes Secret data is base64 encoded, not
encrypted in Git. For non-local use, replace this Secret with values from an
approved secret manager; do not commit real credential values. A local cluster
should have a default StorageClass for the PostgreSQL claim.

After loading the images, delete only the five failed application deployments.
This does not delete or restart PostgreSQL:

```powershell
kubectl delete deployment monolith calendar-service notification-service graphql-service ai-service -n meetingloop --ignore-not-found=true
```

Apply the updated application deployment manifests (PostgreSQL is intentionally
not included), then wait for each rollout and inspect pod status:

```powershell
kubectl apply -f deployment/kubernetes/monolith-deployment.yaml
kubectl apply -f deployment/kubernetes/calendar-deployment.yaml
kubectl apply -f deployment/kubernetes/notification-deployment.yaml
kubectl apply -f deployment/kubernetes/graphql-deployment.yaml
kubectl apply -f deployment/kubernetes/ai-deployment.yaml
kubectl rollout status deployment/monolith -n meetingloop --timeout=180s
kubectl rollout status deployment/calendar-service -n meetingloop --timeout=180s
kubectl rollout status deployment/notification-service -n meetingloop --timeout=180s
kubectl rollout status deployment/graphql-service -n meetingloop --timeout=180s
kubectl rollout status deployment/ai-service -n meetingloop --timeout=180s
kubectl get deployments -n meetingloop
kubectl get pods -n meetingloop -o wide
kubectl get services -n meetingloop
```

All five application Pods should report `Running` and all five application
Deployments should become `Available`. If a Pod reports `ErrImageNeverPull`,
confirm the matching image name exists in Docker Desktop with
`docker images`; do not change the policy to a pulling policy. The workloads
use health probes, resource requests/limits, internal ClusterIP services, and
a shared ConfigMap/Secret.
PostgreSQL starts with an empty database. Initialize it once by running the
existing schema and migrations from `project/data` against the pod (the same
ordered SQL files used by Compose); for example, with `psql` installed and
PowerShell:

```powershell
Get-Content project/data/schema.sql -Raw | kubectl exec -i -n meetingloop deploy/postgres -- psql -U postgres -d meetingloop
Get-Content project/data/migrations/001_user_availability.sql -Raw | kubectl exec -i -n meetingloop deploy/postgres -- psql -U postgres -d meetingloop
Get-Content project/data/migrations/002_action_items_dependencies.sql -Raw | kubectl exec -i -n meetingloop deploy/postgres -- psql -U postgres -d meetingloop
Get-Content project/data/migrations/003_calendar_events.sql -Raw | kubectl exec -i -n meetingloop deploy/postgres -- psql -U postgres -d meetingloop
Get-Content project/data/migrations/004_meeting_schedule_changes.sql -Raw | kubectl exec -i -n meetingloop deploy/postgres -- psql -U postgres -d meetingloop
Get-Content project/data/migrations/005_phase3_infrastructure.sql -Raw | kubectl exec -i -n meetingloop deploy/postgres -- psql -U postgres -d meetingloop
```

For local health checks, port-forward the services in separate terminals, then
run the verifier:

```powershell
kubectl port-forward -n meetingloop service/monolith 3000:3000
kubectl port-forward -n meetingloop service/calendar-service 3010:3010
kubectl port-forward -n meetingloop service/notification-service 3020:3020
kubectl port-forward -n meetingloop service/graphql-service 3030:3030
kubectl port-forward -n meetingloop service/ai-service 3040:3040
.\scripts\check-deployment.ps1
```

The verifier prints `kubectl get pods`, `kubectl get deployments`, `kubectl get
services`, and `gcloud run services list`, checks that Kubernetes pods are
Running and deployments have their desired replicas available, and probes the
five health endpoints. It exits nonzero if any check fails. For a deployed
Cloud Run Calendar endpoint, pass its URL with `-CalendarUrl`.

## Google Cloud Run

Cloud Run hosts only the Calendar Service. Use the build/deploy guide in
[`deployment/gcp/README-gcp.md`](../deployment/gcp/README-gcp.md), which covers
Artifact Registry, Cloud Build, Secret Manager, database reachability, and the
`gcloud builds submit` / `gcloud run deploy` flags. The `deployment/gcp/` image
builds the existing Calendar Service source; its `/health` endpoint stays
available at the Cloud Run URL.

## Secrets management

Kubernetes local credentials are in `deployment/kubernetes/secrets.yaml` as
base64-encoded `Secret` data. Base64 is only an encoding: use an external
secret manager or cluster secret-encryption mechanism outside local
development. Cloud Run receives `DB_PASSWORD`, `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, and `GOOGLE_REFRESH_TOKEN` from Secret Manager, not
literal command arguments. `JWT_SECRET` and `SMTP_PASSWORD` are only required
by their respective Kubernetes workloads.

## Health checks, monitoring, and logs

All Node services use HTTP readiness and liveness probes on `/health`.
PostgreSQL uses `pg_isready` for readiness and liveness. Applications emit
structured JSON logs for service startup, database connection success/failure,
Google sync success/failure/disabled state, notification delivery success or
failure, and dependency enforcement. Kubernetes exposes logs through
`kubectl logs`; Cloud Run logs are available in Cloud Logging. The probes check
process health, not all downstream dependencies; PostgreSQL connection retries
are logged separately.

Useful commands:

```powershell
kubectl logs -n meetingloop deploy/calendar-service
kubectl logs -n meetingloop deploy/notification-service
kubectl describe pods -n meetingloop
```

## Failover and integration fallbacks

- **PostgreSQL:** Monolith, Calendar, and Notification retry database
  connections with exponential backoff and do not accept application traffic
  until connected. Kubernetes restarts failed containers; PostgreSQL data is
  stored on its persistent-volume claim. A database outage therefore prevents
  database-backed workflows rather than returning success-shaped responses.
- **Google Calendar:** Missing Google credentials produce a startup warning and
  disable synchronization while local Calendar Service persistence remains
  operational. When Google is configured but unavailable, events remain stored
  locally and their synchronization state is marked failed; retries apply to
  Google requests.
- **Notifications:** Mock mode logs and persists notifications without SMTP.
  With mock mode disabled, absent SMTP configuration or delivery errors are
  reported to callers; external notification effects do not roll back an
  already committed meeting update.
- **GraphQL and AI:** GraphQL depends on the Monolith for meeting data. The AI
  endpoint reports an unavailable-provider response when its LLM settings are
  absent; neither dependency is required for core Monolith health.

## Verification commands

```powershell
docker compose up --build

kubectl apply -f deployment/kubernetes/
kubectl get deployments -n meetingloop
kubectl get pods -n meetingloop
kubectl get services -n meetingloop

gcloud auth login
bash deployment/gcp/cloudrun-deploy.sh
gcloud run services list
```

The Cloud Run deploy script invokes `gcloud builds submit` and `gcloud run
deploy` with explicit project, region, image, port, resource, environment, and
Secret Manager flags. Its required database connection and target calendar
environment variables are documented in the GCP guide. After successful
deployment, check `https://SERVICE_URL/health`; the response is
`{"status":"ok"}`.
