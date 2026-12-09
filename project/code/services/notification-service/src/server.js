import dotenv from 'dotenv';
import app from './app.js';
import { waitForDatabase } from './notification.repository.js';

dotenv.config();
const port = Number(process.env.PORT) || 3020;
await waitForDatabase();
app.listen(port, () => console.info(JSON.stringify({
  level: 'info',
  event: 'service.started',
  service: 'notification-service',
  port,
})));
