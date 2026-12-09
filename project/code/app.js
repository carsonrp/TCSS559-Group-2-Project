import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import meetingRouter from './src/modules/meetings/index.js';
import availabilityRouter from './src/modules/meetings/availability.routes.js';
import userRouter from './src/modules/users/index.js';
import insightRouter from './src/modules/insights/index.js';
import actionItemsDependenciesRouter from './src/modules/action-items-dependencies/index.js';
import insightsRouter from './src/modules/meetings/insights.routes.js';
import { errorHandler, notFoundHandler } from './src/common/errors/index.js';
import authRouter from './src/modules/auth/auth.routes.js';
import { installMetrics } from './src/common/metrics.js';
import opsRouter from './src/modules/ops/index.js';
import { authenticateJWT, requireRole } from './src/modules/auth/auth.middleware.js';

const app = express();

// GET /metrics for ops-service (Prometheus), plus per-request metrics.
installMetrics(app);

app.use(
  cors({
    origin: true,
    credentials: true,
  })
);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api/auth', authRouter);
app.use('/api/meetings', authenticateJWT(), meetingRouter);
app.use('/api/users', userRouter);
// Meeting Insights and service analytics are admin-only.
app.use('/api/insights', authenticateJWT(), requireRole('admin'), insightRouter);
app.use('/api/ops', authenticateJWT(), requireRole('admin'), opsRouter);
app.use('/api', availabilityRouter);
app.use('/api', authenticateJWT(), actionItemsDependenciesRouter);
app.use('/api/insights', authenticateJWT(), requireRole('admin'), insightsRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
