import http from 'node:http';
import { createApp } from './app';
import { env, redactDatabaseUrl, validateSecurityConfig } from './config/env';
import { logger } from './config/logger';
import { getDb } from './db';
import { getMigrationStatus, runMigrations } from './db/migrate';
import { seedDemoData } from './db/seed';
import { initSocketServer } from './services/socketService';

async function bootstrap() {
  const { warnings } = validateSecurityConfig();
  for (const warning of warnings) {
    logger.warn('security', warning);
  }
  const db = getDb();
  await db.query('SELECT 1 as ok');
  await runMigrations(db);
  await seedDemoData(db);
  const migrationStatus = await getMigrationStatus(db);

  if (env.nodeEnv === 'production' && db.client === 'sqlite') {
    logger.warn(
      'db',
      'Running SQLite in NODE_ENV=production; container restarts on ephemeral hosts (like Render free tier) wipe SQLite data unless a persistent disk or PostgreSQL is configured.',
      { sqlitePath: env.sqlitePath }
    );
  }

  const app = createApp();
  const server = http.createServer(app);
  initSocketServer(server);

  server.listen(env.port, () => {
    logger.info('server', `NariRaksha AI Backend listening on http://localhost:${env.port}`, {
      docs: `http://localhost:${env.port}/api/docs`,
      nodeEnv: env.nodeEnv,
      prototypeTestMode: env.prototypeTestMode,
      dbClient: db.client,
      sqlitePath: db.client === 'sqlite' ? env.sqlitePath : undefined,
      migrationsApplied: migrationStatus.appliedVersions,
    });
  });
}

bootstrap().catch((err) => {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const safeMessage = rawMessage.replace(
    /postgres(?:ql)?:\/\/[^\s'"]+/gi,
    (match) => redactDatabaseUrl(match)
  );
  logger.error('server', 'Failed to bootstrap backend', {
    error: safeMessage,
    dbClient: env.dbClient,
  });
  process.exit(1);
});
