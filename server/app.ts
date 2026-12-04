import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { isDatabaseConnected } from './config/database';
import { env } from './config/env';
import { logger } from './config/logger';
import { correlationIdMiddleware, type CorrelatedRequest } from './middlewares/correlationId';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler';
import { createApiRouter } from './routes';

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Non-browser clients (curl, health probes, server-to-server)
  const normalized = origin.replace(/\/+$/, '');
  if (env.corsOrigins.includes(normalized)) return true;
  if (env.nodeEnv !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)) {
    return true;
  }
  return false;
}

const BACKEND_STATUS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>MediStock Backend API</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #0b1120;
        color: #e2e8f0;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      }
      .card {
        padding: 28px 36px;
        border: 1px solid #1e293b;
        border-radius: 14px;
        background: #111827;
        text-align: center;
      }
      h1 { margin: 0 0 8px; font-size: 20px; color: #f8fafc; }
      p { margin: 0; font-size: 14px; color: #94a3b8; }
      a { color: #38bdf8; text-decoration: none; }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>MediStock Backend API is Running</h1>
      <p>Health check: <a href="/api/health">/api/health</a></p>
    </main>
  </body>
</html>`;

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
      origin(origin, callback) {
        if (isAllowedOrigin(origin)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-Id'],
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(correlationIdMiddleware);

  // Structured request access logging for API routes (/api and /api/v1)
  app.use('/api', (req: CorrelatedRequest, res, next) => {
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

  // API-only root response in production (never serve React SPA from backend)
  if (env.nodeEnv === 'production') {
    app.get('/', (req, res) => {
      if (req.accepts(['html', 'json']) === 'json') {
        return res.json({
          ok: true,
          service: 'MediStock Backend API',
          message: 'MediStock Backend API is Running',
          db: isDatabaseConnected() ? 'connected' : 'disconnected',
          health: '/api/health',
          timestamp: new Date().toISOString(),
        });
      }
      return res.status(200).type('html').send(BACKEND_STATUS_HTML);
    });
  }

  // API 404 + centralized error handler
  app.use('/api', notFoundHandler);
  app.use('/api', errorHandler);

  if (env.nodeEnv === 'production') {
    app.use(notFoundHandler);
    app.use(errorHandler);
  }

  return app;
}
