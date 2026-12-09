import dotenv from 'dotenv';
import app from './app.js';
import { waitForDatabase } from './insights.repository.js';

dotenv.config();
const port = Number(process.env.PORT) || 3050;
await waitForDatabase();
app.listen(port, () => console.log(`Insights Service is running on port ${port}`));
