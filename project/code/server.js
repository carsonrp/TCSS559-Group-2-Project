import app from './app.js';
import env from './src/common/config/env.js';
import pool from './src/common/db/pool.js';

const port = env.PORT;

async function start() {
  let delay = 1000;
  while (true) {
    try {
      await pool.query('SELECT 1');
      console.info(JSON.stringify({
        level: 'info',
        event: 'database.connection_succeeded',
        service: 'monolith',
        host: env.DB_HOST,
      }));
      break;
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error',
        event: 'database.connection_failed',
        service: 'monolith',
        host: env.DB_HOST,
        retry_in_ms: delay,
        message: error.message,
      }));
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 2, 15000);
    }
  }
  app.listen(port, () => console.info(JSON.stringify({
    level: 'info',
    event: 'service.started',
    service: 'monolith',
    port,
  })));
}

start().catch((error) => {
  console.error(JSON.stringify({
    level: 'error',
    event: 'service.start_failed',
    service: 'monolith',
    message: error.message,
  }));
  process.exitCode = 1;
});
