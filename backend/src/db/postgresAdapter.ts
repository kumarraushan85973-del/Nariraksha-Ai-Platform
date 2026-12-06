import { Pool, type PoolConfig } from 'pg';
import { env, redactDatabaseUrl } from '../config/env';
import { logger } from '../config/logger';
import type { DbAdapter, DbQueryExecutor, DbQueryResult } from './types';

function logPostgresError(operation: string, sql: string, err: unknown): void {
  const pgErr = err as { code?: string; constraint?: string; table?: string; message?: string };
  const snippet = sql.trim().replace(/\s+/g, ' ').slice(0, 140);
  logger.error('db.postgres', `PostgreSQL ${operation} failed`, {
    code: pgErr?.code,
    constraint: pgErr?.constraint,
    table: pgErr?.table,
    message: pgErr?.message || String(err),
    sqlSnippet: snippet,
  });
}

function resolveSslConfig(connectionString: string): PoolConfig['ssl'] {
  if (env.databaseSsl === 'false') {
    return false;
  }
  if (env.databaseSsl === 'true') {
    return { rejectUnauthorized: env.databaseSslRejectUnauthorized };
  }

  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';

    if (sslMode === 'disable') return false;
    if (isLocalHost && !sslMode) return false;
    if (sslMode || !isLocalHost) {
      return { rejectUnauthorized: env.databaseSslRejectUnauthorized };
    }
  } catch {
    return { rejectUnauthorized: env.databaseSslRejectUnauthorized };
  }
  return false;
}

export class PostgresAdapter implements DbAdapter {
  public readonly client = 'postgres' as const;
  private pool: Pool;

  constructor(connectionString: string) {
    const ssl = resolveSslConfig(connectionString);
    this.pool = new Pool({
      connectionString,
      ssl,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });

    this.pool.on('error', (err) => {
      logger.error('db.postgres', 'Unexpected PostgreSQL pool error', {
        code: (err as { code?: string }).code,
        message: err.message,
        url: redactDatabaseUrl(connectionString),
      });
    });
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<DbQueryResult<T>> {
    try {
      const result = await this.pool.query(sql, params);
      return {
        rows: result.rows as T[],
        rowCount: result.rowCount ?? result.rows.length,
      };
    } catch (err) {
      logPostgresError('query', sql, err);
      throw err;
    }
  }

  async exec(sql: string): Promise<void> {
    try {
      await this.pool.query(sql);
    } catch (err) {
      logPostgresError('exec', sql, err);
      throw err;
    }
  }

  async transaction<T>(fn: (tx: DbQueryExecutor) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx: DbQueryExecutor = {
        client: this.client,
        query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          const result = await client.query(sql, params);
          return {
            rows: result.rows as R[],
            rowCount: result.rowCount ?? result.rows.length,
          };
        },
        exec: async (sql: string) => {
          await client.query(sql);
        },
      };
      const out = await fn(tx);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      logPostgresError('transaction', 'ROLLBACK', err);
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
