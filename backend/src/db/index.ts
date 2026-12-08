import { env, isPostgresUrl, redactDatabaseUrl } from '../config/env';
import { logger } from '../config/logger';
import { clearAllCaches } from '../utils/ttlCache';
import { PostgresAdapter } from './postgresAdapter';
import { SqliteAdapter } from './sqliteAdapter';
import type { DbAdapter } from './types';

let dbInstance: DbAdapter | null = null;

export function createDbAdapter(): DbAdapter {
  const explicitClient = process.env.DB_CLIENT?.trim().toLowerCase();
  const wantsPostgres =
    explicitClient === 'postgres' ||
    explicitClient === 'postgresql' ||
    (!explicitClient && isPostgresUrl(env.databaseUrl)) ||
    env.dbClient === 'postgres';

  if (wantsPostgres) {
    if (!isPostgresUrl(env.databaseUrl)) {
      throw new Error(
        'DATABASE_CONFIG_ERROR: PostgreSQL selected (DB_CLIENT=postgres), but DATABASE_URL is missing or invalid.'
      );
    }
    logger.info('db', 'Initializing PostgreSQL database adapter', {
      url: redactDatabaseUrl(env.databaseUrl),
    });
    return new PostgresAdapter(env.databaseUrl);
  }

  logger.info('db', 'Initializing SQLite database adapter', { path: env.sqlitePath });
  return new SqliteAdapter(env.sqlitePath);
}

export function getDb(): DbAdapter {
  if (!dbInstance) {
    dbInstance = createDbAdapter();
  }
  return dbInstance;
}

export function setDbForTesting(adapter: DbAdapter | null): void {
  clearAllCaches();
  dbInstance = adapter;
}
