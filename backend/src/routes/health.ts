import { Router } from 'express';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { getDb } from '../db';
import { getMigrationStatus } from '../db/migrate';
import { aiOrchestrator } from '../services/ai/aiOrchestrator';
import { notificationService } from '../services/notifications/notificationService';

const router = Router();

router.get('/', async (_req, res) => {
  const db = getDb();
  let dbHealthy = false;
  let appliedMigrations: string[] = [];
  let pendingMigrations: string[] = [];
  try {
    await db.query('SELECT 1 as ok');
    const migStatus = await getMigrationStatus(db);
    appliedMigrations = migStatus.appliedVersions;
    pendingMigrations = migStatus.pendingVersions;
    dbHealthy = true;
  } catch (err) {
    logger.error('health', 'Database health check failed', {
      client: db.client,
      message: err instanceof Error ? err.message : String(err),
    });
    dbHealthy = false;
  }

  const aiProviders = await aiOrchestrator.getAllHealth();
  const notificationProviders = notificationService.getAllHealth();

  res.status(dbHealthy ? 200 : 503).json({
    status: dbHealthy ? 'ok' : 'degraded',
    service: 'NariRaksha AI Backend',
    version: '1.0.0',
    nodeEnv: env.nodeEnv,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    database: {
      client: db.client,
      connected: dbHealthy,
      appliedMigrations,
      pendingMigrations,
      ephemeralSqliteInProduction: env.nodeEnv === 'production' && db.client === 'sqlite',
    },
    prototypeTestMode: env.prototypeTestMode,
    aiProviders: aiProviders.map((p) => ({ id: p.id, status: p.status, configured: p.configured })),
    notificationProviders: notificationProviders.map((n) => ({
      channel: n.channel,
      status: n.status,
      configured: n.configured,
    })),
  });
});

export default router;
