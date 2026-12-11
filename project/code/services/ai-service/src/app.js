import cors from 'cors';
import express from 'express';
import { LlmUnavailableError } from './llm/client.js';
import { createMockSttClient, SttUnavailableError } from './stt/client.js';
import { UpstreamError } from './tools/monolith.js';
import { installMetrics } from './metrics.js';
import { createRouter } from './routes.js';

export function createApp({ llm, monolith, stt = createMockSttClient() }) {
  const app = express();
  installMetrics(app);
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok', mode: llm.mode, stt_mode: stt.mode }));
  app.use(createRouter({ llm, monolith, stt }));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'AUDIO_TOO_LARGE', message: 'Audio files can be at most 25 MB' } });
    }
    if (error instanceof SttUnavailableError) {
      return res.status(503).json({ error: { code: 'STT_UNAVAILABLE', message: 'The audio could not be transcribed; try again or upload a different file' } });
    }
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
    }
    if (error instanceof LlmUnavailableError) {
      return res.status(503).json({ error: { code: 'LLM_UNAVAILABLE', message: 'The language model did not respond with valid output; nothing was saved' } });
    }
    if (error instanceof UpstreamError) {
      return res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
    }
    console.error(error);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' } });
  });

  return app;
}
