import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const event = {
  id: 9,
  meeting_id: 9,
  title: 'Planning',
  start_time: '2026-11-18T10:00:00.000Z',
  end_time: '2026-11-18T11:00:00.000Z',
  status: 'scheduled',
  google_event_id: null,
  sync_status: 'pending',
};
const repository = {
  createEvent: jest.fn(),
  validateEvent: jest.fn((payload) => payload),
  updateSyncState: jest.fn(),
};
const google = {
  createGoogleEvent: jest.fn(),
  deleteGoogleEvent: jest.fn(),
  isGoogleCalendarConfigured: jest.fn(),
  updateGoogleEvent: jest.fn(),
};
jest.unstable_mockModule('../services/calendar-service/src/calendar.repository.js', () => repository);
jest.unstable_mockModule('../services/calendar-service/src/googleCalendarProvider.js', () => google);

const { createCalendarEvent } = await import('../services/calendar-service/src/calendar.service.js');
const { retryAsync } = await import('../services/calendar-service/src/retry.service.js');

beforeEach(() => {
  jest.clearAllMocks();
  repository.createEvent.mockResolvedValue(event);
  repository.updateSyncState.mockImplementation(async (meetingId, state) => ({
    ...event,
    meeting_id: meetingId,
    ...state,
  }));
  google.isGoogleCalendarConfigured.mockReturnValue(true);
  google.createGoogleEvent.mockResolvedValue({ id: 'google-event-9' });
});

describe('Google Calendar synchronization', () => {
  test('persists and marks the local event synced after Google succeeds', async () => {
    const result = await createCalendarEvent(event);
    expect(repository.createEvent).toHaveBeenCalledWith(event);
    expect(google.createGoogleEvent).toHaveBeenCalledWith(event);
    expect(repository.updateSyncState).toHaveBeenCalledWith(9, {
      google_event_id: 'google-event-9',
      sync_status: 'synced',
    });
    expect(result.sync_status).toBe('synced');
  });

  test('retries failed operations with exponential delay before succeeding', async () => {
    const operation = jest.fn()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockRejectedValueOnce(new Error('temporary'))
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValue('done');
    const wait = jest.fn().mockResolvedValue(undefined);
    await expect(retryAsync(operation, 3, 10, wait)).resolves.toBe('done');
    expect(operation).toHaveBeenCalledTimes(4);
    expect(wait.mock.calls.map(([delay]) => delay)).toEqual([10, 20, 40]);
  });

  test('keeps the local event and marks sync failed when Google rejects it', async () => {
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    google.createGoogleEvent.mockRejectedValue(new Error('Google is unavailable'));
    const result = await createCalendarEvent(event);
    expect(repository.createEvent).toHaveBeenCalled();
    expect(repository.updateSyncState).toHaveBeenCalledWith(9, {
      google_event_id: null,
      sync_status: 'failed',
    });
    expect(result.sync_status).toBe('failed');
    errorLog.mockRestore();
  });
});
