import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app';
import { connectDatabase, disconnectDatabase } from './server/config/database';
import { env } from './server/config/env';
import { logger } from './server/config/logger';
import { outboxWorker } from './server/jobs/outboxWorker';
import { seedDatabaseIfEmpty } from './server/seed/seedData';

async function startServer() {
  const app = createApp();

  if (env.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Bind HTTP port immediately so cloud platforms (e.g. Render) detect an open port right away
  const server = app.listen(env.port, '0.0.0.0', () => {
    logger.info(`MediStock server listening on http://localhost:${env.port}`);
  });

  // Connect MongoDB, seed demo dataset if empty, and start durable outbox worker
  connectDatabase()
    .then(() => seedDatabaseIfEmpty())
    .then(() => {
      outboxWorker.start(30_000);
    })
    .catch((err) => {
      logger.error('Database initialization failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    });

  const shutdown = async () => {
    outboxWorker.stop();
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  logger.error('Failed to start MediStock server', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
