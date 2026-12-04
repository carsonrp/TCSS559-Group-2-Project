import app from './app.js';
import env from './src/common/config/env.js';
import pool from './src/common/db/pool.js';

const port = env.PORT;

async function start() {
  let delay = 1000;
  console.log(`DB_HOST = ${env.DB_HOST}`);
  while (true) {
    try {
      console.log('Attempting PostgreSQL connection');
      await pool.query('SELECT 1');
      console.log('Successfully connected to PostgreSQL');
      break;
    } catch (error) {
      console.error(`PostgreSQL is not ready; retrying in ${delay}ms:`, error.message);
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 2, 15000);
    }
  }
  app.listen(port, () => console.log(`MeetingLoop API is running on port ${port}`));
}

start().catch((error) => {
  console.error('MeetingLoop failed to start:', error);
  process.exitCode = 1;
});
