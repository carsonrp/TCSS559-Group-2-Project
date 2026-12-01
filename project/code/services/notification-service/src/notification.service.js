import { isConfigured, sendEmail } from './emailProvider.js';
import { saveNotification } from './notification.repository.js';
import { ServiceError } from './errors.js';

const supportedTypes = new Set([
  'meeting.created',
  'meeting.updated',
  'meeting.deleted',
  'meeting.blocked',
  'meeting.rescheduled',
  'actionitem.assigned',
]);

export async function sendNotification(payload) {
  const { type, email, meetingTitle } = payload ?? {};
  if (!supportedTypes.has(type) ||
      typeof email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof meetingTitle !== 'string' ||
      !meetingTitle.trim() ||
      meetingTitle.trim().length > 200) {
    throw new ServiceError(
      'type, a valid email address, and meetingTitle are required',
      422,
      'VALIDATION_ERROR'
    );
  }
  const notification = {
    type,
    email: email.trim().toLowerCase(),
    meetingTitle: meetingTitle.trim(),
  };
  if (process.env.NOTIFICATION_MOCK_MODE === 'true') {
    console.info('Mock notification:', notification);
    await saveNotification({ ...notification, deliveryStatus: 'mocked' });
    return { success: true, sent: false, mock: true };
  }
  if (!isConfigured()) {
    throw new ServiceError('SMTP is not configured and mock mode is disabled', 503, 'SMTP_NOT_CONFIGURED');
  }
  try {
    await sendEmail(notification);
  } catch (error) {
    await saveNotification({ ...notification, deliveryStatus: 'failed' });
    throw new ServiceError('Email delivery failed', 502, 'EMAIL_DELIVERY_FAILED', {
      reason: error.message,
    });
  }
  await saveNotification({ ...notification, deliveryStatus: 'sent' });
  return { success: true, sent: true };
}

export default { sendNotification };
