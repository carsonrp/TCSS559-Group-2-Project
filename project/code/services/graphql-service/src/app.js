import express from 'express';
import { execute, GraphQLError, parse, specifiedRules, validate } from 'graphql';
import { createContext, schema } from './schema.js';
import { counter, installMetrics } from './metrics.js';
import { depthLimit } from './depthLimit.js';

// Deepest nesting a query may use (MAX_QUERY_DEPTH). MeetingDetails needs 4.
const MAX_DEPTH = Number(process.env.MAX_QUERY_DEPTH) || 7;
const validationRules = [...specifiedRules, depthLimit(MAX_DEPTH)];

/** Parse, validate (with the depth limit), then execute. */
async function runGraphQL({ source, contextValue, variableValues, operationName }) {
  let document;
  try {
    document = parse(source);
  } catch (error) {
    return { errors: [error instanceof GraphQLError ? error : new GraphQLError(error.message)] };
  }
  const errors = validate(schema, document, validationRules);
  if (errors.length) return { errors };
  return execute({ schema, document, contextValue, variableValues, operationName });
}

// Every GraphQL request hits POST /graphql, so operations are counted by name.
// Names come from clients: keep them short and cap how many are tracked.
const graphqlOperations = counter('graphql_operations_total', 'GraphQL operations, by operation name and result.', ['operation', 'result']);
const MAX_OPERATION_NAMES = 50;
const seenOperations = new Set();

function operationLabel(body) {
  const name = body?.operationName
    || /^\s*(?:query|mutation|subscription)\s+([_A-Za-z][_0-9A-Za-z]*)/.exec(body?.query ?? '')?.[1]
    || 'anonymous';
  if (!/^[_A-Za-z][_0-9A-Za-z]{0,63}$/.test(name)) return 'invalid';
  if (seenOperations.has(name)) return name;
  if (seenOperations.size >= MAX_OPERATION_NAMES) return 'other';
  seenOperations.add(name);
  return name;
}

const app = express();

// GET /metrics for ops-service (Prometheus), plus per-request metrics.
installMetrics(app);

// The browser calls this service directly in development (React on :3001),
// so allow cross-origin requests that carry an Authorization header.
app.use((req, res, next) => {
  res.set({
    'Access-Control-Allow-Origin': req.get('origin') || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});

app.use(express.json({ limit: '1mb' }));
app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
app.post('/graphql', async (req, res, next) => {
  try {
    if (typeof req.body?.query !== 'string') {
      return res.status(400).json({ errors: [{ message: 'query must be a string' }] });
    }
    const result = await runGraphQL({
      source: req.body.query,
      contextValue: createContext(req.get('authorization')),
      variableValues: req.body.variables,
      operationName: req.body.operationName,
    });
    graphqlOperations.inc({ operation: operationLabel(req.body), result: result.errors?.length ? 'error' : 'ok' });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
});
app.use((error, _req, res, _next) => {
  res.status(500).json({ errors: [{ message: error.message }] });
});

export default app;
