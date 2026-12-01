import dotenv from 'dotenv';
import app from './app.js';
import { waitForDatabase } from './notification.repository.js';

dotenv.config();
const port = Number(process.env.PORT) || 3020;
await waitForDatabase();
app.listen(port, () => console.log(`Notification Service is running on port ${port}`));
