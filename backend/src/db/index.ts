import { env } from '../config/env';
import { logger } from '../config/logger';
import { PostgresAdapter } from './postgresAdapter';
import { SqliteAdapter } from './sqliteAdapter';
import type { DbAdapter } from './types';

let dbInstance: DbAdapter | null = null;

export function createDbAdapter(): DbAdapter {
  const usePostgres =
    env.dbClient === 'postgres' &&
    Boolean(env.databaseUrl) &&
    (env.databaseUrl.startsWith('postgres://') || env.databaseUrl.startsWith('postgresql://'));

  if (usePostgres) {
    logger.info('db', 'Initializing PostgreSQL database adapter');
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
  dbInstance = adapter;
}
