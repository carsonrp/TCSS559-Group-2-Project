# ops-service

Service analytics for MeetingLoop: **Prometheus** collects metrics from every
service, and **Grafana** shows them. There is no application code here, only
configuration. It runs as two Compose containers, `ops-prometheus` and
`ops-grafana`.

```
monolith / calendar / notification / graphql / ai / insights
        GET /metrics (every 15 s)
                 |
         ops-prometheus (private "ops" network, no host port)  -- 7 days of data (OPS_RETENTION)
            |                \
   ops-grafana (:3100)    Monolith GET /api/ops/query, /api/ops/query_range (JWT)
   "MeetingLoop services"        |
        dashboard            Frontend Ops tab
```

## Files

| Path | Purpose |
| --- | --- |
| `prometheus/prometheus.yml` | Scrape targets: one job per service (the `job` label) |
| `grafana/provisioning/datasources/prometheus.yml` | Prometheus data source |
| `grafana/provisioning/dashboards/dashboards.yml` | Loads dashboards from `grafana/dashboards/` |
| `grafana/dashboards/meetingloop.json` | The "MeetingLoop services" dashboard (Grafana's home page) |

## Metrics each service exposes

Every service serves `GET /metrics` in the Prometheus text format from
`src/metrics.js` (the Monolith: `src/common/metrics.js`). The file has no
dependencies and is identical in every service; keep the copies in sync.

| Metric | Type | Labels | Notes |
| --- | --- | --- | --- |
| `http_requests_total` | counter | `method`, `route`, `status` | `route` is the pattern (`/api/meetings/:id`); unmatched paths are `unmatched` |
| `http_request_duration_seconds` | histogram | `method`, `route` | Server-Sent Events streams are left out |
| `http_requests_in_flight` | gauge | | Includes open streams |
| `process_resident_memory_bytes`, `nodejs_heap_size_used_bytes`, `process_cpu_seconds_total`, `process_start_time_seconds` | gauge | | Process health |
| `graphql_operations_total` | counter | `operation`, `result` | GraphQL Service only; at most 50 operation names, then `other` |
| `insights_sse_connections` | gauge | | Insights Service only: open live-insights streams |

`/metrics` and `/health` themselves are not counted. `/metrics` is not proxied
by nginx; Prometheus reaches it on the Compose network.

## Running

`docker compose up --build` starts both containers.

- Grafana: http://localhost:3100 (port: `GRAFANA_PORT`). Anyone can view; sign in
  as `admin` / `GRAFANA_ADMIN_PASSWORD` (default `meetingloop-local-only`) to edit.
- Prometheus: not reachable from the host. See "Access and security" below.
- Frontend: the **Ops** tab, through the Monolith's authenticated `/api/ops`
  routes (`OPS_PROMETHEUS_URL`).

Anonymous Grafana access is for local development; turn it off before deploying
anywhere shared.

## Useful queries

```promql
up                                                       # 1 = service reachable
sum by (job) (rate(http_requests_total[5m]))             # requests per second
sum by (job) (rate(http_requests_total{status=~"5.."}[5m]))
  / sum by (job) (rate(http_requests_total[5m]))         # 5xx share
histogram_quantile(0.95, sum by (job, le) (rate(http_request_duration_seconds_bucket[5m])))
topk(10, sum by (job, method, route) (rate(http_requests_total[5m])))
```

## Access and security

Prometheus has no login of its own, so it is closed off and the Monolith's token is
the only way in:

- **No host port, private network.** `ops-prometheus` is only on the internal `ops`
  Docker network (`internal: true`: no published ports, no internet). The Monolith,
  Grafana and the services it collects `/metrics` from are the only containers on it;
  the frontend, nginx and PostgreSQL are not.
- **Reads go through the Monolith.** `GET /api/ops/...` requires the JWT from
  `POST /api/auth/login` for a user with role `admin` (401 without a valid token, 403
  for other roles). The Monolith forwards only read-only Prometheus API endpoints, each
  with its own parameter allowlist:

  | Monolith path | Prometheus API |
  | --- | --- |
  | `GET /api/ops/query?query=&time=` | `/api/v1/query` |
  | `GET /api/ops/query_range?query=&start=&end=&step=` | `/api/v1/query_range` (range at most 31 days, at most 11,000 points) |
  | `GET /api/ops/series?match[]=&start=&end=` | `/api/v1/series` |
  | `GET /api/ops/labels?match[]=&start=&end=` | `/api/v1/labels` |
  | `GET /api/ops/label/{name}/values` | `/api/v1/label/{name}/values` |
  | `GET /api/ops/targets?state=` | `/api/v1/targets` |
  | `GET /api/ops/metadata?metric=&limit=` | `/api/v1/metadata` |
  | `GET /api/ops/status/buildinfo` | `/api/v1/status/buildinfo` |

  Anything else (admin, TSDB, lifecycle or write endpoints) does not exist on the
  Monolith. Times are checked before forwarding, unknown parameters are dropped,
  responses carry `Cache-Control: no-store`, and each read is logged as a JSON line
  (`{"event":"ops.read","user_id":…,"endpoint":…}`).

Example with curl (admin account):

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"Password123"}' | sed -E 's/.*"token":"([^"]+)".*/\1/')
curl -s "http://localhost:3000/api/ops/targets?state=active" -H "Authorization: Bearer $TOKEN"
```

**Debugging only:** to open the Prometheus UI temporarily, publish it on this machine's
loopback with an override file (not committed) and remove it afterwards:

```yaml
# docker-compose.debug.yml
services:
  ops-prometheus:
    networks: [ops, default]
    ports: ["127.0.0.1:9090:9090"]
```

```bash
docker compose -f docker-compose.yml -f docker-compose.debug.yml up -d ops-prometheus
```

**Still open (not covered by this setup):** Grafana allows anonymous viewing
(`GF_AUTH_ANONYMOUS_ENABLED`), and every service's `GET /metrics` is reachable on its
published port without a token.
