import { createApp } from './server/app';
import { connectDatabase, disconnectDatabase } from './server/config/database';
import { env } from './server/config/env';
import { logger } from './server/config/logger';
import { outboxWorker } from './server/jobs/outboxWorker';
import { seedDatabaseIfEmpty } from './server/seed/seedData';

async function startServer() {
  // Connect persistent MongoDB Atlas (prod) or local dev replica set before serving traffic
  await connectDatabase();
  await seedDatabaseIfEmpty();

  const app = createApp();

  // Attach Vite middleware ONLY in local development; production Render runs API-only
  if (env.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  outboxWorker.start(30_000);

  const server = app.listen(env.port, '0.0.0.0', () => {
    logger.info(`MediStock Backend API listening on 0.0.0.0:${env.port}`, {
      nodeEnv: env.nodeEnv,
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
