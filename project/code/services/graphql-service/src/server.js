import dotenv from 'dotenv';
import app from './app.js';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '../../.env' });
const port = Number(process.env.PORT) || 3030;
app.listen(port, () => {
  console.info(JSON.stringify({
    level: 'info',
    event: 'service.started',
    service: 'graphql-service',
    port,
  }));
});
