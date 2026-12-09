import { env } from '../../common/config/env.js';

const typeByAction = {
  created: 'meeting.created',
  updated: 'meeting.updated',
  deleted: 'meeting.deleted',
  blocked: 'meeting.blocked',
  rescheduled: 'meeting.rescheduled',
};

async function send(type, meeting) {
  if (!env.NOTIFICATION_SERVICE_URL) {
    console.warn(`Notification '${type}' skipped: NOTIFICATION_SERVICE_URL is not configured.`);
    return { sent: false, skipped: true, reason: 'Notification Service is not configured' };
  }
  const recipients = [...new Set([
    meeting.organizer?.email,
    ...(meeting.attendees ?? []).map((attendee) => attendee.email),
  ].filter(Boolean))];
  if (recipients.length === 0) {
    return { sent: false, skipped: true, reason: 'No notification recipients are available' };
  }
  const headers = { 'content-type': 'application/json' };
  const results = await Promise.all(recipients.map(async (email) => {
    const response = await fetch(new URL('/notifications', env.NOTIFICATION_SERVICE_URL), {
      method: 'POST',
      headers,
      body: JSON.stringify({ type, email, meetingTitle: meeting.title }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error(`Notification Service returned HTTP ${response.status}`);
    }
    return response.json();
  }));
  return { sent: results.some((result) => result.sent), results };
}

export const sendMeetingCreatedEmail = (meeting) => send(typeByAction.created, meeting);
export const sendMeetingUpdatedEmail = (meeting) => send(typeByAction.updated, meeting);
export const sendMeetingDeletedEmail = (meeting) => send(typeByAction.deleted, meeting);
export const sendDependencyBlockedEmail = (meeting) => send(typeByAction.blocked, meeting);
export const sendRescheduledEmail = (meeting) => send(typeByAction.rescheduled, meeting);

export default {
  sendDependencyBlockedEmail,
  sendMeetingCreatedEmail,
  sendMeetingDeletedEmail,
  sendMeetingUpdatedEmail,
  sendRescheduledEmail,
};
