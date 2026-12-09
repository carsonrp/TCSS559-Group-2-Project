import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { env } from '../src/common/config/env.js';
import {
  sendMeetingCreatedEmail,
  sendMeetingUpdatedEmail,
} from '../src/modules/notifications/notification.service.js';

const originalUrl = env.NOTIFICATION_SERVICE_URL;
const originalFetch = globalThis.fetch;

afterEach(() => {
  env.NOTIFICATION_SERVICE_URL = originalUrl;
  globalThis.fetch = originalFetch;
});

describe('Meeting Management Notification Service client', () => {
  test('sends one notification request per meeting recipient', async () => {
    env.NOTIFICATION_SERVICE_URL = 'http://notification.test';
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, sent: false, mock: true }),
    });

    await sendMeetingCreatedEmail({
      id: 8,
      title: 'Planning',
      organizer: { email: 'organizer@example.com' },
      attendees: [{ email: 'attendee@example.com' }, { email: 'organizer@example.com' }],
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      new URL('/notifications', 'http://notification.test'),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          type: 'meeting.created',
          email: 'organizer@example.com',
          meetingTitle: 'Planning',
        }),
      })
    );
  });

  test('reports unconfigured notification service without attempting SMTP locally', async () => {
    env.NOTIFICATION_SERVICE_URL = '';
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(sendMeetingUpdatedEmail({
      title: 'Planning',
      organizer: { email: 'organizer@example.com' },
    })).resolves.toMatchObject({ sent: false, skipped: true });
    expect(globalThis.fetch).toBe(originalFetch);
    warning.mockRestore();
  });
});
