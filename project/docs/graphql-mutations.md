# GraphQL mutations

The GraphQL service has two mutations, both thin wrappers over the Monolith's
action item endpoints, so the Monolith keeps all validation (the owner must
attend the meeting, allowed status changes).

- `createActionItem(meeting_id, input: CreateActionItemInput!)` calls `POST /api/meetings/{id}/action-items`
- `updateActionItem(id, input: UpdateActionItemInput!)` calls `PATCH /api/action-items/{id}`

## Security and limits

- The GraphQL context verifies the JWT (HS256, `JWT_SECRET`, same as the Monolith).
- Mutations need a valid token (`UNAUTHENTICATED` otherwise) and a role in
  `MUTATION_ROLES`, default `admin,user` (`FORBIDDEN` otherwise).
- Every operation is checked against a depth limit before it runs
  (`MAX_QUERY_DEPTH`, default 7). Deeper queries fail with `DEPTH_LIMIT_EXCEEDED`.

## Examples

Send `Authorization: Bearer <token>` from `POST /api/auth/login`.

### Create an action item

```graphql
mutation {
  createActionItem(
    meeting_id: 11
    input: { description: "Send the roadmap summary", owner_id: 2, due_date: "2026-12-15T17:00:00Z" }
  ) {
    id
    description
    status
    owner { name }
  }
}
```

```json
{ "data": { "createActionItem": { "id": 6, "description": "Send the roadmap summary", "status": "open", "owner": { "name": "Daniel Lee" } } } }
```

### Mark it done

```graphql
mutation {
  updateActionItem(id: 6, input: { status: done }) { id status }
}
```

```json
{ "data": { "updateActionItem": { "id": 6, "status": "done" } } }
```

### Owner not in the meeting (Monolith validation passes through)

```graphql
mutation {
  createActionItem(meeting_id: 11, input: { description: "Cost estimate", owner_id: 3 }) { id }
}
```

```json
{ "errors": [{ "message": "...", "extensions": { "code": "OWNER_NOT_PARTICIPANT", "status": 422 } }], "data": null }
```

### No token

```json
{ "errors": [{ "message": "Sign in with a valid token to run mutations", "extensions": { "code": "UNAUTHENTICATED", "status": 401 } }], "data": null }
```

### Query too deep

```graphql
{ meeting(id: 1) { action_items { source_meeting { action_items { source_meeting { action_items { source_meeting { id } } } } } } } }
```

```json
{ "errors": [{ "message": "Query depth 8 exceeds the limit of 7", "extensions": { "code": "DEPTH_LIMIT_EXCEEDED", "status": 400 } }] }
```
