#!/usr/bin/env node
// MeetingLoop MCP server over stdio. An MCP client (an AI desktop app or IDE)
// starts this process and talks to it on stdin/stdout, so all logging goes to
// stderr. Credentials come from the environment, as the MCP spec asks for
// stdio servers.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createClient } from './client.js';
import { createServer, SERVER_NAME } from './server.js';

const env = process.env;

const client = createClient({
  apiUrl: env.MEETINGLOOP_API_URL || 'http://localhost:3000',
  aiUrl: env.MEETINGLOOP_AI_URL || 'http://localhost:3040',
  token: env.MEETINGLOOP_TOKEN || undefined,
  email: env.MEETINGLOOP_EMAIL || undefined,
  password: env.MEETINGLOOP_PASSWORD || undefined,
  timeoutMs: Number(env.MEETINGLOOP_TIMEOUT_MS) || 10000,
  aiTimeoutMs: Number(env.MEETINGLOOP_AI_TIMEOUT_MS) || 120000,
});

async function main() {
  if (!env.MEETINGLOOP_TOKEN && !(env.MEETINGLOOP_EMAIL && env.MEETINGLOOP_PASSWORD)) {
    console.error(`[${SERVER_NAME}] Warning: no credentials; set MEETINGLOOP_TOKEN, or MEETINGLOOP_EMAIL and MEETINGLOOP_PASSWORD. Tools will fail with 401.`);
  }
  await createServer(client).connect(new StdioServerTransport());
  console.error(`[${SERVER_NAME}] MCP server running on stdio (API ${env.MEETINGLOOP_API_URL || 'http://localhost:3000'})`);
}

main().catch((error) => {
  console.error(`[${SERVER_NAME}] Fatal error:`, error);
  process.exit(1);
});
