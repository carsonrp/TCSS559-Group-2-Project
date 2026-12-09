import { afterAll, describe, expect, test } from '@jest/globals';
import monolithApp from '../app.js';
import calendarApp from '../services/calendar-service/src/app.js';
import notificationApp from '../services/notification-service/src/app.js';
import graphqlApp from '../services/graphql-service/src/app.js';
import insightsApp from '../services/insights-service/src/app.js';
import { createApp as createAiApp } from '../services/ai-service/src/app.js';
import { createMockClient } from '../services/ai-service/src/llm/client.js';

const aiApp = createAiApp({ llm: createMockClient(), monolith: {} });

const servers = [];

async function checkHealth(app, expected = { status: 'ok' }) {
  const server = app.listen(0);
  servers.push(server);
  await new Promise((resolve) => server.once('listening', resolve));
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/health`);
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual(expected);
}

afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe('Phase III health endpoints', () => {
  test('monolith health is available', () => checkHealth(monolithApp));
  test('calendar service health is available', () => checkHealth(calendarApp));
  test('notification service health is available', () => checkHealth(notificationApp));
  test('GraphQL service health is available', () => checkHealth(graphqlApp));
  test('AI service health is available', () => checkHealth(aiApp, { status: 'ok', mode: 'mock' }));
  test('insights service health is available', () => checkHealth(insightsApp));
});
