import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { logger } from './config/logger';
import { correlationIdMiddleware, type CorrelatedRequest } from './middlewares/correlationId';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler';
import { createApiRouter } from './routes';

export function createApp(): Express {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: env.nodeEnv === 'production' ? undefined : false,
    })
  );

  app.use(
    cors({
      origin: env.corsOrigins.length > 0 ? env.corsOrigins : true,
      credentials: true,
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(correlationIdMiddleware);

  // Structured request access logging for API routes
  app.use(['/api', '/api/v1'], (req: CorrelatedRequest, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      logger.info('HTTP request', {
        correlationId: req.correlationId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        latencyMs: Date.now() - start,
      });
    });
    next();
  });

  const apiRouter = createApiRouter();
  app.use('/api/v1', apiRouter);
  app.use('/api', apiRouter);

  // API 404 + centralized error handler scoped to API prefixes so Vite SPA fallback still works
  app.use(['/api', '/api/v1'], notFoundHandler);
  app.use(['/api', '/api/v1'], errorHandler);

  return app;
}
