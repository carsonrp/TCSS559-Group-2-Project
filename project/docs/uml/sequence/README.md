# MeetingLoop — UML Sequence Diagrams

Sequence diagrams show how a request moves between the frontend, the services and
the database, in order. Messages are numbered.

| # | Diagram | What it covers |
|---|---------|----------------|
| 1 | [A GraphQL query across the services](01-graphql-query.png) | Browser → nginx → GraphQL Service (validation, resolvers, per-request cache) → Monolith (JWT, admin check) → Insights Service / PostgreSQL, for a `MeetingDetails` query: the root `meeting` call, parallel calls for insights, readiness, dependencies and action items, nested owner and upstream-meeting lookups, the 403 path for non-admins, and the response |

Each diagram is available as `.puml` (source), `.png` (raster) and `.svg` (vector, best for reports).

## Regenerating

The diagrams are written in [PlantUML](https://plantuml.com/sequence-diagram).
Shared styling lives in `_style.iuml` (same palette as `../activity/`).

```sh
# from this folder, with plantuml.jar downloaded and Java installed
java -jar plantuml.jar -tsvg *.puml
java -jar plantuml.jar -tpng -Sdpi=150 *.puml
```
