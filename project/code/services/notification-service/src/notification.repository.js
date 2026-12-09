import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '../../.env' });
const { Pool } = pg;
const dbHost = process.env.DB_HOST || 'postgres';
const pool = new Pool({
  host: dbHost,
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'meetingloop',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
  connectionTimeoutMillis: 5000,
});
pool.on('error', (error) => console.error(JSON.stringify({
  level: 'error',
  event: 'database.pool_error',
  service: 'notification-service',
  message: error.message,
})));

export async function saveNotification({ type, email, meetingTitle, deliveryStatus }) {
  const result = await pool.query(
    `INSERT INTO notification_records (type, email, meeting_title, delivery_status)
     VALUES ($1, $2, $3, $4)
     RETURNING id, type, email, meeting_title, delivery_status, created_at`,
    [type, email, meetingTitle, deliveryStatus]
  );
  return result.rows[0];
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
        service: 'notification-service',
        host: dbHost,
      }));
      return;
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        event: 'database.connection_failed',
        service: 'notification-service',
        host: dbHost,
        retry_in_ms: delay,
        message: error.message,
      }));
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 2, 15000);
    }
  }
}

export default { saveNotification, waitForDatabase };
