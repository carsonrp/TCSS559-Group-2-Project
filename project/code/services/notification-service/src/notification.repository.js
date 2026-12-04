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
pool.on('error', (error) => console.error('Notification Service PostgreSQL pool error:', error));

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
  console.log(`DB_HOST = ${dbHost}`);
  while (true) {
    try {
      console.log('Attempting PostgreSQL connection');
      await pool.query('SELECT 1');
      console.log('Successfully connected to PostgreSQL');
      return;
    } catch (error) {
      console.error(`Notification Service PostgreSQL is not ready; retrying in ${delay}ms:`, error.message);
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 2, 15000);
    }
  }
}

export default { saveNotification, waitForDatabase };
