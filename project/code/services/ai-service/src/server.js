import dotenv from 'dotenv';
import { createApp } from './app.js';
import { createLlmClient } from './llm/client.js';
import { createMonolithClient } from './tools/monolith.js';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '../../.env' });

const llm = createLlmClient(process.env);
const monolith = createMonolithClient({ baseUrl: process.env.MONOLITH_URL || 'http://localhost:3000' });
const port = Number(process.env.PORT) || 3040;

createApp({ llm, monolith }).listen(port, () => {
  console.log(`AI Service is running on port ${port} in ${llm.mode} mode`);
});
