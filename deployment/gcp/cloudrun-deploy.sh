#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SERVICE="${CLOUD_RUN_SERVICE:-calendar-service}"
PROJECT="${GCP_PROJECT_ID:-$(gcloud config get-value project 2>/dev/null)}"
REGION="${GCP_REGION:-us-west1}"
IMAGE_TAG="${IMAGE_TAG:-$(date -u +%Y%m%d%H%M%S)}"

required_values=(DB_HOST DB_PORT DB_NAME DB_USER GOOGLE_CALENDAR_ID)
for name in "${required_values[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    printf 'Missing required environment variable: %s\n' "$name" >&2
    exit 1
  fi
done
if [[ -z "$PROJECT" ]]; then
  printf 'Set GCP_PROJECT_ID or select a project with gcloud config set project.\n' >&2
  exit 1
fi

gcloud config set project "$PROJECT" --quiet
if ! gcloud artifacts repositories describe meetingloop \
  --location "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
  printf 'Artifact Registry repository "meetingloop" is required in %s.\n' "$REGION" >&2
  printf 'Create it with: gcloud artifacts repositories create meetingloop --repository-format=docker --location=%s --project=%s\n' "$REGION" "$PROJECT" >&2
  exit 1
fi

if ! gcloud secrets describe db-password --project "$PROJECT" >/dev/null 2>&1; then
  printf 'Secret Manager secret "db-password" must exist and have an enabled version.\n' >&2
  exit 1
fi

IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/meetingloop/${SERVICE}:${IMAGE_TAG}"
SECRET_BINDINGS="DB_PASSWORD=db-password:latest"
for binding in \
  "GOOGLE_CLIENT_ID=google-client-id" \
  "GOOGLE_CLIENT_SECRET=google-client-secret" \
  "GOOGLE_REFRESH_TOKEN=google-refresh-token"; do
  variable="${binding%%=*}"
  secret="${binding#*=}"
  if gcloud secrets describe "$secret" --project "$PROJECT" >/dev/null 2>&1; then
    SECRET_BINDINGS="${SECRET_BINDINGS},${variable}=${secret}:latest"
  else
    printf 'Optional Secret Manager secret "%s" is absent; Google Calendar sync will be disabled unless all Google credentials are configured.\n' "$secret" >&2
  fi
done

cd "$ROOT_DIR"
gcloud builds submit \
  --project "$PROJECT" \
  --region "$REGION" \
  --config deployment/gcp/cloudbuild.yaml \
  --substitutions="_REGION=${REGION},_IMAGE_TAG=${IMAGE_TAG}" \
  .

deploy_args=(
  "$SERVICE"
  --project "$PROJECT"
  --region "$REGION"
  --platform managed
  --image "$IMAGE"
  --port 3010
  --cpu 1
  --memory 512Mi
  --min 0
  --max 3
  --concurrency 80
  --timeout 300
  --allow-unauthenticated
  --set-env-vars "DB_HOST=${DB_HOST},DB_PORT=${DB_PORT},DB_NAME=${DB_NAME},DB_USER=${DB_USER},GOOGLE_CALENDAR_ID=${GOOGLE_CALENDAR_ID}"
  --set-secrets "$SECRET_BINDINGS"
)

if [[ -n "${RUNTIME_SERVICE_ACCOUNT:-}" ]]; then
  deploy_args+=(--service-account "$RUNTIME_SERVICE_ACCOUNT")
fi

gcloud run deploy "${deploy_args[@]}"
SERVICE_URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format='value(status.url)')"
printf 'Cloud Run service: %s\n' "$SERVICE_URL"
printf 'Health endpoint: %s/health\n' "$SERVICE_URL"
curl --fail --silent --show-error "${SERVICE_URL}/health"
printf '\n'
