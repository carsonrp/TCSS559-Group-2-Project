import { env } from '../../common/config/env.js';
import AppError from '../../common/errors/AppError.js';
import pool from '../../common/db/pool.js';

async function request(path, { method = 'GET', body } = {}) {
  if (!env.CALENDAR_SERVICE_URL) {
    throw new AppError('Calendar Service URL is not configured', 503, 'CALENDAR_SERVICE_UNAVAILABLE');
  }

  let response;
  try {
    response = await fetch(new URL(path, env.CALENDAR_SERVICE_URL), {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    throw new AppError('Calendar Service is unavailable', 503, 'CALENDAR_SERVICE_UNAVAILABLE', {
      reason: error.message,
    });
  }

  if (!response.ok) {
    const responseText = await response.text();
    throw new AppError('Calendar Service rejected the request', 502, 'CALENDAR_SERVICE_ERROR', {
      status: response.status,
      response: responseText,
    });
  }
  if (response.status === 204) {
    return null;
  }
  return response.json();
}

async function saveLocalFallback(meeting, { cancelled = false } = {}) {
  const result = await pool.query(
    `INSERT INTO calendar_events
       (meeting_id, start_time, end_time, status, title, description, sync_status)
     VALUES ($1, $2, $3, $4, $5, $6, 'failed')
     ON CONFLICT (meeting_id) DO UPDATE
       SET start_time = EXCLUDED.start_time,
           end_time = EXCLUDED.end_time,
           status = EXCLUDED.status,
           title = EXCLUDED.title,
           description = EXCLUDED.description,
           sync_status = 'failed',
           updated_at = NOW()
     RETURNING id, meeting_id, start_time, end_time, status, title, description,
               google_event_id, sync_status`,
    [
      meeting.id,
      meeting.start_time,
      meeting.end_time,
      cancelled ? 'cancelled' : meeting.status,
      meeting.title,
      meeting.description,
    ]
  );
  return result.rows[0];
}

export async function createCalendarEvent(meeting) {
  try {
    return await request('/calendar/events', {
      method: 'POST',
      body: {
        meeting_id: meeting.id,
        start_time: meeting.start_time,
        end_time: meeting.end_time,
        status: meeting.status,
        title: meeting.title,
        description: meeting.description,
      },
    });
  } catch (error) {
    console.error('Calendar Service unavailable; saving a failed-sync local event:', error.message);
    return saveLocalFallback(meeting);
  }
}

export async function updateCalendarEvent(meeting) {
  try {
    return await request(`/calendar/events/by-meeting/${meeting.id}`, {
      method: 'PUT',
      body: {
        start_time: meeting.start_time,
        end_time: meeting.end_time,
        status: meeting.status,
        title: meeting.title,
        description: meeting.description,
      },
    });
  } catch (error) {
    console.error('Calendar Service unavailable; saving a failed-sync local event:', error.message);
    return saveLocalFallback(meeting);
  }
}

export async function deleteCalendarEvent(meetingId) {
  try {
    return await request(`/calendar/events/by-meeting/${meetingId}`, { method: 'DELETE' });
  } catch (error) {
    console.error('Calendar Service unavailable; retaining a failed-sync local event:', error.message);
    const result = await pool.query(
      `UPDATE calendar_events
       SET status = 'cancelled', sync_status = 'failed', updated_at = NOW()
       WHERE meeting_id = $1`,
      [meetingId]
    );
    return result.rowCount > 0;
  }
}

export default { createCalendarEvent, deleteCalendarEvent, updateCalendarEvent };
