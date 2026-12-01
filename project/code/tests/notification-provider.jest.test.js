import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const emailProvider = {
  isConfigured: jest.fn(),
  sendEmail: jest.fn(),
};
const repository = { saveNotification: jest.fn() };
jest.unstable_mockModule('../services/notification-service/src/emailProvider.js', () => emailProvider);
jest.unstable_mockModule('../services/notification-service/src/notification.repository.js', () => repository);

const { sendNotification } = await import('../services/notification-service/src/notification.service.js');

beforeEach(() => {
  jest.clearAllMocks();
  emailProvider.isConfigured.mockReturnValue(true);
  emailProvider.sendEmail.mockResolvedValue({ messageId: 'message-1' });
  repository.saveNotification.mockResolvedValue({ id: 1 });
});

describe('Notification Service providers', () => {
  test('records and sends an email in SMTP mode', async () => {
    delete process.env.NOTIFICATION_MOCK_MODE;
    await expect(sendNotification({
      type: 'meeting.updated',
      email: 'user@example.com',
      meetingTitle: 'Sprint Planning',
    })).resolves.toEqual({ success: true, sent: true });
    expect(emailProvider.sendEmail).toHaveBeenCalledWith({
      type: 'meeting.updated',
      email: 'user@example.com',
      meetingTitle: 'Sprint Planning',
    });
    expect(repository.saveNotification).toHaveBeenCalledWith(expect.objectContaining({
      deliveryStatus: 'sent',
    }));
  });

  test('logs and records without sending mail in mock mode', async () => {
    process.env.NOTIFICATION_MOCK_MODE = 'true';
    const log = jest.spyOn(console, 'info').mockImplementation(() => {});
    await expect(sendNotification({
      type: 'actionitem.assigned',
      email: 'user@example.com',
      meetingTitle: 'Sprint Planning',
    })).resolves.toEqual({ success: true, sent: false, mock: true });
    expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    expect(repository.saveNotification).toHaveBeenCalledWith(expect.objectContaining({
      deliveryStatus: 'mocked',
    }));
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
