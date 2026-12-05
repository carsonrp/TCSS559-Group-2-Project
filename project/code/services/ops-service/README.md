# ops-service

Service analytics for MeetingLoop: **Prometheus** collects metrics from every
service, and **Grafana** shows them. There is no application code here, only
configuration. It runs as two Compose containers, `ops-prometheus` and
`ops-grafana`.

```
monolith / calendar / notification / graphql / ai / insights
        GET /metrics (every 15 s)
                 |
         ops-prometheus (:9090)  -- 7 days of data (OPS_RETENTION)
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
- Prometheus: http://localhost:9090 (query UI and Status > Targets).
- Frontend: the **Ops** tab, through the Monolith's authenticated `/api/ops`
  routes (`OPS_PROMETHEUS_URL`).

Anonymous Grafana access and the published Prometheus port are for local
development; turn them off before deploying anywhere shared.

## Useful queries

```promql
up                                                       # 1 = service reachable
sum by (job) (rate(http_requests_total[5m]))             # requests per second
sum by (job) (rate(http_requests_total{status=~"5.."}[5m]))
  / sum by (job) (rate(http_requests_total[5m]))         # 5xx share
histogram_quantile(0.95, sum by (job, le) (rate(http_request_duration_seconds_bucket[5m])))
topk(10, sum by (job, method, route) (rate(http_requests_total[5m])))
```
