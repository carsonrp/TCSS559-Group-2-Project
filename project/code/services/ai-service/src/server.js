import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { createLlmClient } from './llm/client.js';
import { createMonolithClient } from './tools/monolith.js';

// Reads the repo root .env (used by Docker Compose) and then project/code/.env
// (used by the monolith). A value already set wins, so either file works.
const here = path.dirname(fileURLToPath(import.meta.url));
const envFiles = process.env.DOTENV_CONFIG_PATH
  ? [process.env.DOTENV_CONFIG_PATH]
  : [path.resolve(here, '../../../../../.env'), path.resolve(here, '../../../.env')];
dotenv.config({ path: envFiles, quiet: true });

const llm = createLlmClient(process.env);
const monolith = createMonolithClient({ baseUrl: process.env.MONOLITH_URL || 'http://localhost:3000' });
const port = Number(process.env.AI_PORT) || 3040;

createApp({ llm, monolith }).listen(port, () => {
  const missing = ['LLM_API_URL', 'LLM_API_KEY', 'LLM_MODEL'].filter((name) => !process.env[name]);
  const reason = llm.mode === 'mock' && missing.length ? ` (missing ${missing.join(', ')})` : '';
  console.log(`AI Service is running on port ${port} in ${llm.mode} mode${reason}`);
});
