import express from 'express';
import { gauge, installMetrics } from './metrics.js';
import { subscriberCount } from './insights.stream.js';
import insightsRouter from './insights.routes.js';
import { errorHandler } from './errors.js';

const app = express();

// GET /metrics for ops-service (Prometheus), plus per-request metrics.
installMetrics(app);
gauge('insights_sse_connections', 'Open Server-Sent Events streams for live insights.', [], subscriberCount);
app.use(express.json({ limit: '1mb' }));
app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
app.use('/insights', insightsRouter);
app.use((_req, res) => res.status(404).json({
  error: { code: 'NOT_FOUND', message: 'Route not found', details: null },
}));
app.use(errorHandler);

export default app;
