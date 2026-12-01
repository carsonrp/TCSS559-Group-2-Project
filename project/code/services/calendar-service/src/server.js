import app from './app.js';
import { waitForDatabase } from './calendar.repository.js';

const port = Number(process.env.PORT) || 3010;
await waitForDatabase();
app.listen(port, () => console.log(`Calendar Service is running on port ${port}`));
