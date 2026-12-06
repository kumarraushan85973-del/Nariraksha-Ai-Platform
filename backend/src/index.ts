import http from 'node:http';
import { createApp } from './app';
import { env, validateSecurityConfig } from './config/env';
import { logger } from './config/logger';
import { runMigrations } from './db/migrate';
import { seedDemoData } from './db/seed';
import { initSocketServer } from './services/socketService';

async function bootstrap() {
  const { warnings } = validateSecurityConfig();
  for (const warning of warnings) {
    logger.warn('security', warning);
  }
  await runMigrations();
  await seedDemoData();

  const app = createApp();
  const server = http.createServer(app);
  initSocketServer(server);

  server.listen(env.port, () => {
    logger.info('server', `NariRaksha AI Backend listening on http://localhost:${env.port}`, {
      docs: `http://localhost:${env.port}/api/docs`,
      prototypeTestMode: env.prototypeTestMode,
      dbClient: env.dbClient,
    });
  });
}

bootstrap().catch((err) => {
  logger.error('server', 'Failed to bootstrap backend', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
