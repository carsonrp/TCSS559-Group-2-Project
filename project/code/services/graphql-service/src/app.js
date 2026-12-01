import express from 'express';
import { buildSchema, graphql } from 'graphql';

const schema = buildSchema(`
  type Meeting {
    id: Int!
    title: String!
    description: String
    start_time: String!
    end_time: String!
    status: String!
    organizer_id: Int!
  }
  type Query {
    health: String!
    meetings: [Meeting!]!
    meeting(id: Int!): Meeting
  }
`);

async function getMeetingData(path, authorization) {
  const monolithUrl = process.env.MONOLITH_URL || 'http://localhost:3000';
  const response = await fetch(new URL(path, monolithUrl), {
    headers: authorization ? { authorization } : {},
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    const error = new Error(`Meeting Management returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const payload = await response.json();
  return payload.data;
}

const root = {
  health: () => 'ok',
  meetings: (_args, context) => getMeetingData('/api/meetings', context.authorization),
  meeting: async ({ id }, context) => {
    const result = await getMeetingData(`/api/meetings/${id}`, context.authorization);
    return result?.data ?? result ?? null;
  },
};

const app = express();
app.use(express.json({ limit: '1mb' }));
app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
app.post('/graphql', async (req, res, next) => {
  try {
    if (typeof req.body?.query !== 'string') {
      return res.status(400).json({ errors: [{ message: 'query must be a string' }] });
    }
    const result = await graphql({
      schema,
      source: req.body.query,
      rootValue: root,
      contextValue: { authorization: req.get('authorization') },
      variableValues: req.body.variables,
      operationName: req.body.operationName,
    });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
});
app.use((error, _req, res, _next) => {
  res.status(500).json({ errors: [{ message: error.message }] });
});

export default app;
