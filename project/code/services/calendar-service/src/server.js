import app from './app.js';
import { waitForDatabase } from './calendar.repository.js';
import { getMissingGoogleCalendarSettings } from './googleCalendarProvider.js';

const port = Number(process.env.PORT) || 3010;
const missingSettings = getMissingGoogleCalendarSettings();
if (missingSettings.length > 0) {
  console.warn(JSON.stringify({
    level: 'warn',
    event: 'google_calendar.disabled',
    reason: 'missing_configuration',
    missing: missingSettings,
  }));
} else {
  console.info(JSON.stringify({ level: 'info', event: 'google_calendar.configuration_valid' }));
}
await waitForDatabase();
app.listen(port, () => console.info(JSON.stringify({
  level: 'info',
  event: 'service.started',
  service: 'calendar-service',
  port,
})));
