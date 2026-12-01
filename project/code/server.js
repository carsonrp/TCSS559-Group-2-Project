import app from './app.js';
import env from './src/common/config/env.js';
import pool from './src/common/db/pool.js';

const port = env.PORT;

async function start() {
  let delay = 1000;
  while (true) {
    try {
      await pool.query('SELECT 1');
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
