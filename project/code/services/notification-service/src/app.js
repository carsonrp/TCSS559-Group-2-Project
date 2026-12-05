import express from 'express';
import { installMetrics } from './metrics.js';
import notificationRouter from './notification.routes.js';
import { errorHandler } from './errors.js';

const app = express();

// GET /metrics for ops-service (Prometheus), plus per-request metrics.
installMetrics(app);
app.use(express.json({ limit: '1mb' }));
app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
app.use('/notifications', notificationRouter);
app.use((_req, res) => res.status(404).json({
  error: { code: 'NOT_FOUND', message: 'Route not found' },
}));
app.use(errorHandler);

export default app;
