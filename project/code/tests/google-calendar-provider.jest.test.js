import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';

const axios = jest.fn();
axios.post = jest.fn();
jest.unstable_mockModule('axios', () => ({ default: axios }));

const originalEnvironment = Object.fromEntries([
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'GOOGLE_REFRESH_TOKEN',
  'GOOGLE_CALENDAR_ID',
].map((key) => [key, process.env[key]]));

process.env.GOOGLE_CLIENT_ID = 'client-id';
process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost/oauth/callback';
process.env.GOOGLE_REFRESH_TOKEN = 'refresh-token';
process.env.GOOGLE_CALENDAR_ID = 'primary';

const provider = await import('../services/calendar-service/src/googleCalendarProvider.js');

beforeAll(() => {
  axios.post.mockResolvedValue({ data: { access_token: 'access-token', expires_in: 3600 } });
  axios.mockResolvedValue({ data: { id: 'google-event-1' } });
});

afterAll(() => {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe('Google Calendar REST provider', () => {
  test('does not require a redirect URI for refresh-token synchronization', () => {
    delete process.env.GOOGLE_REDIRECT_URI;
    expect(provider.isGoogleCalendarConfigured()).toBe(true);
  });

  test('reports missing required settings without exposing credential values', () => {
    const calendarId = process.env.GOOGLE_CALENDAR_ID;
    delete process.env.GOOGLE_CALENDAR_ID;
    expect(provider.isGoogleCalendarConfigured()).toBe(false);
    expect(provider.getMissingGoogleCalendarSettings()).toContain('GOOGLE_CALENDAR_ID');
    if (calendarId !== undefined) {
      process.env.GOOGLE_CALENDAR_ID = calendarId;
    }
  });

  test('creates, reads, updates, and deletes Google events with 5-second timeouts', async () => {
    const event = {
      meeting_id: 17,
      title: 'Planning',
      description: 'Sprint planning',
      start_time: '2026-11-18T10:00:00Z',
      end_time: '2026-11-18T11:00:00Z',
    };

    await provider.createGoogleEvent(event);
    await provider.getGoogleEvent('google-event-1');
    await provider.updateGoogleEvent('google-event-1', event);
    await provider.deleteGoogleEvent('google-event-1');

    expect(axios.post.mock.calls[0][2].timeout).toBe(5000);
    expect(axios.mock.calls.map(([config]) => config.method)).toEqual([
      'POST',
      'GET',
      'PUT',
      'DELETE',
    ]);
    expect(axios.mock.calls.every(([config]) => config.timeout === 5000)).toBe(true);
    expect(axios.mock.calls[0][0].url).toContain('/calendars/primary/events');
  });
});
