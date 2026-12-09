import express from 'express';
import { installMetrics } from './metrics.js';
import axios from 'axios';

const app = express();

// GET /metrics for ops-service (Prometheus), plus per-request metrics.
installMetrics(app);
app.use(express.json({ limit: '1mb' }));
app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

app.post('/assistant', async (req, res, next) => {
  try {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt || prompt.length > 10000) {
      return res.status(422).json({
        error: { code: 'VALIDATION_ERROR', message: 'prompt must contain 1 to 10000 characters' },
      });
    }
    const { LLM_API_URL, LLM_API_KEY, LLM_MODEL } = process.env;
    if (!LLM_API_URL || !LLM_API_KEY || !LLM_MODEL) {
      return res.status(503).json({
        error: { code: 'LLM_NOT_CONFIGURED', message: 'LLM API settings are required' },
      });
    }
    const response = await axios.post(LLM_API_URL, {
      model: LLM_MODEL,
      messages: [{ role: 'user', content: prompt }],
    }, {
      timeout: 15000,
      headers: { authorization: `Bearer ${LLM_API_KEY}` },
    });
    const content = response.data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      return res.status(502).json({
        error: { code: 'INVALID_LLM_RESPONSE', message: 'LLM API returned no assistant content' },
      });
    }
    return res.status(200).json({ response: content });
  } catch (error) {
    return next(error);
  }
});

app.use((error, _req, res, _next) => {
  res.status(502).json({
    error: { code: 'LLM_REQUEST_FAILED', message: 'LLM API request failed' },
  });
});

export default app;
