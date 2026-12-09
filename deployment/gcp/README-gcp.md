# Calendar Service on Google Cloud Run

This deploys `project/code/services/calendar-service` as the independent
`calendar-service` Cloud Run service. The production image uses the service's
existing Node 22 Docker runtime and exposes its existing `GET /health` route.

## Prerequisites

- A Google Cloud project with billing enabled.
- `gcloud`, Docker, and `curl` installed; a working `gcloud auth login`.
- Cloud Build, Cloud Run, Artifact Registry, and Secret Manager APIs enabled.
- `roles/artifactregistry.writer`, `roles/cloudbuild.builds.editor`, and
  `roles/run.admin`; permission to act as the Cloud Run runtime service account.
- A PostgreSQL database reachable from Cloud Run. For a private database,
  configure a Serverless VPC Access connector and egress before deploying.
- The database schema, migrations, and `calendar_events` table already applied.

Set project and region, then enable required APIs and create the image repository:

```bash
gcloud auth login
gcloud config set project YOUR_GCP_PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com secretmanager.googleapis.com
gcloud artifacts repositories create meetingloop \
  --repository-format=docker --location=us-west1
```

`YOUR_GCP_PROJECT_ID` is the project identifier you own, not a credential.

## Store credentials in Secret Manager

The deployment uses Secret Manager references, never literal credentials in
Cloud Run command arguments or source files. Create secret versions using
secure values supplied in your shell; do not commit them. Read the DB password
without echoing it, then create the secret and its first version:

```bash
read -rs -p "Database password: " DB_PASSWORD; echo
gcloud secrets create db-password --replication-policy=automatic
printf '%s' "$DB_PASSWORD" | gcloud secrets versions add db-password \
  --data-file=-
```

Run the `create` command only once for a secret that does not exist; use
`versions add` to rotate an existing secret. When Google Calendar
synchronization is desired, securely set the three Google environment variables
and create their secrets:

```bash
printf '%s' "$GOOGLE_CLIENT_ID" | gcloud secrets create google-client-id \
  --data-file=- --replication-policy=automatic
printf '%s' "$GOOGLE_CLIENT_SECRET" | gcloud secrets create google-client-secret \
  --data-file=- --replication-policy=automatic
printf '%s' "$GOOGLE_REFRESH_TOKEN" | gcloud secrets create google-refresh-token \
  --data-file=- --replication-policy=automatic
```

To grant the runtime identity access (replace the account with the service
account selected for Cloud Run):

```bash
gcloud secrets add-iam-policy-binding db-password \
  --member="serviceAccount:RUNTIME_SERVICE_ACCOUNT" \
  --role=roles/secretmanager.secretAccessor
```

Repeat the binding for each configured Google secret. If `RUNTIME_SERVICE_ACCOUNT`
is not provided to the deploy script, grant access to the project's default
Compute Engine service account. Cloud Run's public service identity is only
needed for API health access; use authentication and ingress controls appropriate
to the application before exposing real meeting data.

## Deploy

Set the database connection details and the target calendar ID. Google secrets
are optional; without all three Google secret versions, startup logs a warning
and local calendar persistence remains available with Google sync disabled.

```bash
export GCP_PROJECT_ID="$(gcloud config get-value project)"
export GCP_REGION=us-west1
export DB_HOST=your-reachable-postgres-host
export DB_PORT=5432
export DB_NAME=meetingloop
export DB_USER=postgres
export GOOGLE_CALENDAR_ID=primary
export RUNTIME_SERVICE_ACCOUNT=meetingloop-runtime@YOUR_GCP_PROJECT_ID.iam.gserviceaccount.com

bash deployment/gcp/cloudrun-deploy.sh
```

The script runs the following build and deploy operations with the required
project, region, container, environment, secret, resource, and public-health
flags:

```bash
gcloud builds submit \
  --project "$GCP_PROJECT_ID" \
  --region "$GCP_REGION" \
  --config deployment/gcp/cloudbuild.yaml \
  --substitutions="_REGION=${GCP_REGION},_IMAGE_TAG=${IMAGE_TAG}" \
  .

gcloud run deploy calendar-service \
  --project "$GCP_PROJECT_ID" \
  --region "$GCP_REGION" \
  --platform managed \
  --image "${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/meetingloop/calendar-service:${IMAGE_TAG}" \
  --port 3010 --cpu 1 --memory 512Mi --min 0 --max 3 \
  --concurrency 80 --timeout 300 --allow-unauthenticated \
  --set-env-vars "DB_HOST=${DB_HOST},DB_PORT=${DB_PORT},DB_NAME=${DB_NAME},DB_USER=${DB_USER},GOOGLE_CALENDAR_ID=${GOOGLE_CALENDAR_ID}" \
  --set-secrets "DB_PASSWORD=db-password:latest,GOOGLE_CLIENT_ID=google-client-id:latest,GOOGLE_CLIENT_SECRET=google-client-secret:latest,GOOGLE_REFRESH_TOKEN=google-refresh-token:latest"
```

The script omits Google secret bindings when the corresponding secrets do not
exist; Cloud Run still deploys, and Calendar Service reports missing settings in
its structured startup warning. It validates `db-password`, since a working
database is required by this service before it opens its HTTP listener.

After deployment, the script prints and checks the service URL. Manual check:

```bash
gcloud run services list --project "$GCP_PROJECT_ID" --region "$GCP_REGION"
curl --fail "https://SERVICE_URL/health"
```

Expected response:

```json
{"status":"ok"}
```

## Runtime and monitoring

Cloud Run captures the service's JSON logs in Cloud Logging. Entries cover
service startup, database connection failures and recovery, and Google Calendar
sync success, failure, or intentional disablement. The HTTP liveness/readiness
endpoint is `/health`. Database unavailability delays service startup and
causes Cloud Run startup health checks to fail; Google Calendar API failures
do not discard the durable local calendar event.
