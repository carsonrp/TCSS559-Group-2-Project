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
import { authenticateJWT } from './src/modules/auth/auth.middleware.js';

const app = express();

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
app.use('/api/insights', authenticateJWT(), insightRouter);
app.use('/api', availabilityRouter);
app.use('/api', authenticateJWT(), actionItemsDependenciesRouter);
app.use('/api/insights', authenticateJWT(), insightsRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
