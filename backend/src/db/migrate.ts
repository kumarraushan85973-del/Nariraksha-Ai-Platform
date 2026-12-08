import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../config/logger';
import { TtlCache } from '../utils/ttlCache';
import { getDb } from './index';
import type { DbAdapter } from './types';

const migrationStatusCache = new TtlCache<{
  totalAvailable: number;
  appliedVersions: string[];
  pendingVersions: string[];
}>(60_000, 16);

function listMigrationFiles(client: DbAdapter['client']): { dir: string; files: string[] } {
  const dir = path.resolve(__dirname, '..', '..', 'migrations', client);
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  return { dir, files };
}

async function getAppliedMigrationSet(db: DbAdapter): Promise<Set<string>> {
  const existsQuery =
    db.client === 'sqlite'
      ? "SELECT name AS table_name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'"
      : "SELECT to_regclass('public.schema_migrations') AS table_name";
  const tableCheck = await db.query<{ table_name: string | null }>(existsQuery);
  const tableExists = Boolean(tableCheck.rows[0]?.table_name);
  if (!tableExists) {
    return new Set<string>();
  }

  const applied = await db.query<{ version: string }>(
    'SELECT version FROM schema_migrations ORDER BY version ASC'
  );
  return new Set(applied.rows.map((row) => row.version));
}

export async function getMigrationStatus(db: DbAdapter = getDb()): Promise<{
  totalAvailable: number;
  appliedVersions: string[];
  pendingVersions: string[];
}> {
  const cached = migrationStatusCache.get(db.client);
  if (cached && cached.pendingVersions.length === 0) {
    return cached;
  }
  const { files } = listMigrationFiles(db.client);
  const appliedSet = await getAppliedMigrationSet(db);
  const status = {
    totalAvailable: files.length,
    appliedVersions: files.filter((f) => appliedSet.has(f)),
    pendingVersions: files.filter((f) => !appliedSet.has(f)),
  };
  if (status.pendingVersions.length === 0) {
    migrationStatusCache.set(db.client, status);
  }
  return status;
}

export async function runMigrations(db: DbAdapter = getDb()): Promise<void> {
  migrationStatusCache.delete(db.client);
  const { dir: migrationDir, files } = listMigrationFiles(db.client);
  const appliedSet = await getAppliedMigrationSet(db);
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (appliedSet.has(file)) {
      continue;
    }

    const fullPath = path.join(migrationDir, file);
    const sql = fs.readFileSync(fullPath, 'utf-8');

    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
    });

    newlyApplied.push(file);
    logger.info('migration', `Applied migration ${file}`, { client: db.client });
  }

  if (db.client === 'sqlite') {
    const fkCheck = await db.query<{ foreign_keys: number }>('PRAGMA foreign_keys');
    const fkEnabled = Number(fkCheck.rows[0]?.foreign_keys) === 1;
    if (!fkEnabled) {
      throw new Error('SQLite PRAGMA foreign_keys is disabled; foreign key enforcement is required.');
    }
  }

  logger.info('migration', 'Database migration check complete', {
    client: db.client,
    totalMigrations: files.length,
    newlyAppliedCount: newlyApplied.length,
    newlyApplied,
  });
}

if (require.main === module) {
  runMigrations()
    .then(() => {
      console.log('Migrations completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
