import pg from 'pg';
import dotenv from 'dotenv';
import { ServiceError } from './errors.js';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '../../.env' });
const { Pool } = pg;
const dbHost = process.env.DB_HOST || 'postgres';
const pool = new Pool({
  host: dbHost,
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'meetingloop',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
  max: 10,
  connectionTimeoutMillis: 3000,
});
pool.on('error', (error) => {
  console.error(JSON.stringify({
    level: 'error',
    event: 'database.pool_error',
    service: 'calendar-service',
    message: error.message,
  }));
});

export async function createEvent(event) {
  const result = await pool.query(
    `INSERT INTO calendar_events
       (meeting_id, start_time, end_time, status, title, description, sync_status)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending')
     ON CONFLICT (meeting_id) DO UPDATE
       SET start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time,
           status = EXCLUDED.status, title = EXCLUDED.title,
           description = EXCLUDED.description, sync_status = 'pending', updated_at = NOW()
     RETURNING id, meeting_id, start_time, end_time, status, title, description, google_event_id,
               sync_status, created_at, updated_at`,
    [
      event.meeting_id,
      event.start_time,
      event.end_time,
      event.status ?? 'scheduled',
      event.title,
      event.description,
    ]
  );
  return result.rows[0];
}

export async function findEventById(id) {
  const result = await pool.query(
    `SELECT id, meeting_id, start_time, end_time, status, title, description, google_event_id,
            sync_status, created_at, updated_at
     FROM calendar_events WHERE id = $1`,
    [id]
  );
  return result.rows[0] ?? null;
}

export async function findEventByMeetingId(meetingId) {
  const result = await pool.query(
    `SELECT id, meeting_id, start_time, end_time, status, title, description, google_event_id,
            sync_status, created_at, updated_at
     FROM calendar_events WHERE meeting_id = $1`,
    [meetingId]
  );
  return result.rows[0] ?? null;
}

export async function updateEvent(id, event) {
  const result = await pool.query(
    `UPDATE calendar_events
     SET start_time = COALESCE($2, start_time),
         end_time = COALESCE($3, end_time),
         status = COALESCE($4, status),
         title = COALESCE($5, title),
         description = COALESCE($6, description),
         sync_status = 'pending',
         updated_at = NOW()
     WHERE id = $1
     RETURNING id, meeting_id, start_time, end_time, status, title, description, google_event_id,
               sync_status, created_at, updated_at`,
    [
      id,
      event.start_time ?? null,
      event.end_time ?? null,
      event.status ?? null,
      event.title ?? null,
      event.description ?? null,
    ]
  );
  return result.rows[0] ?? null;
}

export async function updateEventByMeetingId(meetingId, event) {
  const result = await pool.query(
    `UPDATE calendar_events
     SET start_time = COALESCE($2, start_time),
         end_time = COALESCE($3, end_time),
         status = COALESCE($4, status),
         title = COALESCE($5, title),
         description = COALESCE($6, description),
         sync_status = 'pending',
         updated_at = NOW()
     WHERE meeting_id = $1
     RETURNING id, meeting_id, start_time, end_time, status, title, description, google_event_id,
               sync_status, created_at, updated_at`,
    [
      meetingId,
      event.start_time ?? null,
      event.end_time ?? null,
      event.status ?? null,
      event.title ?? null,
      event.description ?? null,
    ]
  );
  return result.rows[0] ?? null;
}

export async function deleteEvent(id) {
  const result = await pool.query('DELETE FROM calendar_events WHERE id = $1 RETURNING id', [id]);
  return result.rowCount > 0;
}

export async function deleteEventByMeetingId(meetingId) {
  const result = await pool.query('DELETE FROM calendar_events WHERE meeting_id = $1 RETURNING id', [meetingId]);
  return result.rowCount > 0;
}

export async function updateSyncState(meetingId, { google_event_id, sync_status }) {
  const result = await pool.query(
    `UPDATE calendar_events
     SET google_event_id = $2, sync_status = $3, updated_at = NOW()
     WHERE meeting_id = $1
     RETURNING id, meeting_id, start_time, end_time, status, title, description, google_event_id,
               sync_status, created_at, updated_at`,
    [meetingId, google_event_id ?? null, sync_status]
  );
  return result.rows[0] ?? null;
}

export async function markEventCancelled(meetingId) {
  const result = await pool.query(
    `UPDATE calendar_events
     SET status = 'cancelled', sync_status = 'pending', updated_at = NOW()
     WHERE meeting_id = $1
     RETURNING id, meeting_id, start_time, end_time, status, title, description, google_event_id,
               sync_status, created_at, updated_at`,
    [meetingId]
  );
  return result.rows[0] ?? null;
}

export async function findAvailabilityRows(userIds) {
  const result = await pool.query(
    `SELECT user_id, available_start, available_end
     FROM user_availability
     WHERE user_id = ANY($1::int[])
     ORDER BY user_id, available_start, available_end`,
    [userIds]
  );
  return result.rows;
}

export async function findExistingUserIds(userIds) {
  const result = await pool.query('SELECT id FROM users WHERE id = ANY($1::int[])', [userIds]);
  return result.rows.map((row) => row.id);
}

export async function findBusyTimes(userIds) {
  const result = await pool.query(
    `SELECT COALESCE(ce.start_time, m.start_time) AS start_time,
            COALESCE(ce.end_time, m.end_time) AS end_time
     FROM meetings m
     LEFT JOIN calendar_events ce ON ce.meeting_id = m.id
     LEFT JOIN meeting_attendees ma ON ma.meeting_id = m.id
     WHERE COALESCE(ce.status, m.status) NOT IN ('cancelled', 'blocked')
       AND (m.organizer_id = ANY($1::int[]) OR ma.user_id = ANY($1::int[]))
     ORDER BY COALESCE(ce.start_time, m.start_time)`,
    [userIds]
  );
  return result.rows;
}

export function closePool() {
  return pool.end();
}

export async function waitForDatabase() {
  let delay = 1000;
  while (true) {
    try {
      await pool.query('SELECT 1');
      console.info(JSON.stringify({
        level: 'info',
        event: 'database.connection_succeeded',
        service: 'calendar-service',
        host: dbHost,
      }));
      return;
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        event: 'database.connection_failed',
        service: 'calendar-service',
        host: dbHost,
        retry_in_ms: delay,
        message: error.message,
      }));
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 2, 15000);
    }
  }
}

export function validateEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new ServiceError('Event body must be an object', 422, 'VALIDATION_ERROR');
  }
  const meetingId = Number(event.meeting_id);
  const start = new Date(event.start_time);
  const end = new Date(event.end_time);
  const status = event.status ?? 'scheduled';
  if (!Number.isInteger(meetingId) || meetingId <= 0 ||
      Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start ||
      typeof status !== 'string' || status.trim().length === 0 || status.length > 50) {
    throw new ServiceError('meeting_id, start_time, and end_time must describe a valid event', 422, 'VALIDATION_ERROR');
  }
  return {
    meeting_id: meetingId,
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    status: status.trim(),
    title: typeof event.title === 'string' ? event.title.trim() : null,
    description: typeof event.description === 'string' ? event.description : null,
  };
}

export default {
  createEvent,
  deleteEvent,
  deleteEventByMeetingId,
  findAvailabilityRows,
  findBusyTimes,
  findEventById,
  findEventByMeetingId,
  markEventCancelled,
  findExistingUserIds,
  updateEvent,
  updateEventByMeetingId,
  updateSyncState,
  waitForDatabase,
};
