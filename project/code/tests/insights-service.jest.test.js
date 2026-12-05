import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import express from 'express';
import { env } from '../src/common/config/env.js';

process.env.INSIGHTS_POLL_MS = '40';

const repository = {
  waitForDatabase: jest.fn(),
  closePool: jest.fn(),
  findMeetingsInRange: jest.fn(),
  findMeetingForInsights: jest.fn(),
  findAttendeesForMeetings: jest.fn(),
  findOverlappingMeetings: jest.fn(),
  findDataFingerprint: jest.fn(),
};
jest.unstable_mockModule('../services/insights-service/src/insights.repository.js', () => ({
  ...repository,
  default: repository,
}));

const { default: insightsApp } = await import('../services/insights-service/src/app.js');
const { default: insightRouter, forwardToInsightsService } = await import('../src/modules/insights/index.js');
const { subscriberCount } = await import('../services/insights-service/src/insights.stream.js');

const servers = [];
async function listen(app) {
  const server = app.listen(0);
  servers.push(server);
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
});

const meetingRow = {
  id: 4,
  title: 'Design Review',
  status: 'scheduled',
  start_time: '2026-11-02T17:00:00Z',
  end_time: '2026-11-02T18:00:00Z',
  organizer_id: 1,
  organizer_name: 'Alice Martinez',
  organizer_department: 'Product',
  organizer_team: 'Platform',
  organizer_timezone: 'America/Los_Angeles',
  organizer_working_hours_start: '09:00:00',
  organizer_working_hours_end: '17:00:00',
};

describe('Insights Service HTTP API', () => {
  let baseUrl;
  beforeEach(async () => {
    Object.values(repository).forEach((fn) => fn.mockReset());
    baseUrl ??= await listen(insightsApp);
  });

  test('GET /insights/summary returns the computed summary', async () => {
    repository.findMeetingsInRange.mockResolvedValue([meetingRow]);
    repository.findAttendeesForMeetings.mockResolvedValue([]);

    const response = await fetch(
      `${baseUrl}/insights/summary?start=2026-11-01T00:00:00Z&end=2026-11-30T00:00:00Z`
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.totals).toMatchObject({ meetings: 1, active_meetings: 1, person_hours: 1 });
    expect(body.data.range).toEqual({
      start: '2026-11-01T00:00:00.000Z',
      end: '2026-11-30T00:00:00.000Z',
      time_zone: 'UTC',
    });
    expect(repository.findAttendeesForMeetings).toHaveBeenCalledWith([4]);
  });

  test('GET /insights/summary rejects invalid dates with 422', async () => {
    const response = await fetch(`${baseUrl}/insights/summary?start=not-a-date`);
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect(repository.findMeetingsInRange).not.toHaveBeenCalled();
  });

  test('GET /insights/meetings/:id returns 404 for an unknown meeting', async () => {
    repository.findMeetingForInsights.mockResolvedValue(null);
    const response = await fetch(`${baseUrl}/insights/meetings/999`);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'MEETING_NOT_FOUND' } });
  });

  test('GET /insights/meetings/:id returns participant insights', async () => {
    repository.findMeetingForInsights.mockResolvedValue(meetingRow);
    repository.findAttendeesForMeetings.mockResolvedValue([]);
    repository.findOverlappingMeetings.mockResolvedValue([]);

    const response = await fetch(`${baseUrl}/insights/meetings/4`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toMatchObject({ meeting_id: 4, participant_count: 1, duration_minutes: 60 });
  });
});

describe('Monolith forwarding to the Insights Service', () => {
  const originalUrl = env.INSIGHTS_SERVICE_URL;
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    env.INSIGHTS_SERVICE_URL = originalUrl;
    globalThis.fetch = originalFetch;
  });

  function mockResponse() {
    const res = { status: jest.fn(), json: jest.fn() };
    res.status.mockReturnValue(res);
    return res;
  }

  test('forwards the path and query string and passes the status through', async () => {
    env.INSIGHTS_SERVICE_URL = 'http://insights.test';
    globalThis.fetch = jest.fn().mockResolvedValue({
      status: 404,
      json: async () => ({ error: { code: 'MEETING_NOT_FOUND' } }),
    });
    const res = mockResponse();
    const next = jest.fn();

    await forwardToInsightsService({ url: '/summary?start=2026-11-01' }, res, next);

    expect(String(globalThis.fetch.mock.calls[0][0])).toBe('http://insights.test/insights/summary?start=2026-11-01');
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: { code: 'MEETING_NOT_FOUND' } });
    expect(next).not.toHaveBeenCalled();
  });

  test('returns 503 when the service cannot be reached', async () => {
    env.INSIGHTS_SERVICE_URL = 'http://insights.test';
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));
    const next = jest.fn();

    await forwardToInsightsService({ url: '/meetings/1' }, mockResponse(), next);

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 503, code: 'INSIGHTS_SERVICE_UNAVAILABLE' });
  });

  test('returns 503 when the service URL is not configured', async () => {
    env.INSIGHTS_SERVICE_URL = '';
    const next = jest.fn();
    await forwardToInsightsService({ url: '/meetings/1' }, mockResponse(), next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 503 });
  });
});

/** Reads SSE events from a fetch response, one at a time. */
function eventReader(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return async function nextEvent() {
    for (;;) {
      const boundary = buffer.indexOf('\n\n');
      if (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const fields = Object.fromEntries(
          block.split('\n').filter((line) => line && !line.startsWith(':')).map((line) => {
            const i = line.indexOf(':');
            return [line.slice(0, i), line.slice(i + 1).trim()];
          })
        );
        if (fields.event) return { event: fields.event, data: JSON.parse(fields.data) };
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('stream ended');
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

const waitFor = async (check, timeout = 2000) => {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe('Insights Service SSE stream', () => {
  let baseUrl;
  beforeEach(async () => {
    Object.values(repository).forEach((fn) => fn.mockReset());
    baseUrl ??= await listen(insightsApp);
  });

  test('sends the summary at once, pushes it again when the data changes, and cleans up', async () => {
    let fingerprint = 'v1';
    repository.findDataFingerprint.mockImplementation(async () => fingerprint);
    repository.findMeetingsInRange.mockResolvedValue([meetingRow]);
    repository.findAttendeesForMeetings.mockResolvedValue([]);

    const controller = new AbortController();
    const response = await fetch(
      `${baseUrl}/insights/stream?start=2026-11-01T00:00:00Z&end=2026-11-08T00:00:00Z&tz=UTC`,
      { signal: controller.signal }
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/event-stream/);
    const nextEvent = eventReader(response);

    const first = await nextEvent();
    expect(first.event).toBe('summary');
    expect(first.data.data.totals.meetings).toBe(1);
    expect(first.data.data.by_day).toHaveLength(7);

    // A second meeting appears.
    repository.findMeetingsInRange.mockResolvedValue([meetingRow, { ...meetingRow, id: 5 }]);
    fingerprint = 'v2';
    const second = await nextEvent();
    expect(second.event).toBe('summary');
    expect(second.data.data.totals.meetings).toBe(2);

    controller.abort();
    await waitFor(() => subscriberCount() === 0);
  });

  test('rejects invalid parameters with JSON before opening a stream', async () => {
    const response = await fetch(`${baseUrl}/insights/stream?start=nope`);
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('Monolith SSE pass-through', () => {
  const originalUrl = env.INSIGHTS_SERVICE_URL;
  afterEach(() => {
    env.INSIGHTS_SERVICE_URL = originalUrl;
  });

  test('streams events from the service through /api/insights/stream', async () => {
    Object.values(repository).forEach((fn) => fn.mockReset());
    repository.findDataFingerprint.mockResolvedValue('same');
    repository.findMeetingsInRange.mockResolvedValue([meetingRow]);
    repository.findAttendeesForMeetings.mockResolvedValue([]);
    env.INSIGHTS_SERVICE_URL = await listen(insightsApp);

    const gateway = express();
    gateway.use('/api/insights', insightRouter);
    const gatewayUrl = await listen(gateway);

    const controller = new AbortController();
    const response = await fetch(`${gatewayUrl}/api/insights/stream?tz=UTC`, { signal: controller.signal });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    const first = await eventReader(response)();
    expect(first.data.data.totals.meetings).toBe(1);

    controller.abort();
    await waitFor(() => subscriberCount() === 0);
  });

  test('passes service validation errors through as JSON', async () => {
    env.INSIGHTS_SERVICE_URL = await listen(insightsApp);
    const gateway = express();
    gateway.use('/api/insights', insightRouter);
    const gatewayUrl = await listen(gateway);

    const response = await fetch(`${gatewayUrl}/api/insights/stream?end=bad`);
    expect(response.status).toBe(422);
  });
});
