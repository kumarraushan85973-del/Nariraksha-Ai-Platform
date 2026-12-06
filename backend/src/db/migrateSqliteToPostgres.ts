import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { env, isPostgresUrl, redactDatabaseUrl } from '../config/env';
import { logger } from '../config/logger';
import { backupSqliteDatabase, type BackupVerificationResult } from './backupSqlite';
import { runMigrations } from './migrate';
import { PostgresAdapter } from './postgresAdapter';
import type { DbAdapter } from './types';

interface TableSpec {
  name: string;
  booleanColumns: Set<string>;
}

// Strict parent-before-child order so every foreign key exists prior to child insertion
const MIGRATION_TABLES: TableSpec[] = [
  { name: 'users', booleanColumns: new Set(['is_demo']) },
  {
    name: 'user_settings',
    booleanColumns: new Set([
      'consent_cloud_audio',
      'test_mode',
      'auto_record_sos_evidence',
      'auto_share_live_location',
    ]),
  },
  { name: 'trusted_contacts', booleanColumns: new Set(['is_test_contact', 'share_live_gps']) },
  { name: 'locations', booleanColumns: new Set() },
  { name: 'voice_sessions', booleanColumns: new Set() },
  { name: 'detection_events', booleanColumns: new Set(['is_emergency_triggered']) },
  { name: 'emergency_alerts', booleanColumns: new Set(['test_mode']) },
  { name: 'alert_deliveries', booleanColumns: new Set() },
  { name: 'emergency_evidence', booleanColumns: new Set() },
  { name: 'emergency_location_updates', booleanColumns: new Set() },
  { name: 'messages', booleanColumns: new Set(['consent_confirmed', 'test_mode']) },
  { name: 'message_delivery_events', booleanColumns: new Set() },
  { name: 'sandbox_inbox', booleanColumns: new Set(['secret_verified']) },
  { name: 'system_logs', booleanColumns: new Set() },
];

function convertRowValues(
  row: Record<string, unknown>,
  columns: string[],
  booleanColumns: Set<string>
): unknown[] {
  return columns.map((col) => {
    const val = row[col];
    if (val === undefined) return null;
    if (booleanColumns.has(col)) {
      return val === null ? null : Boolean(val);
    }
    return val;
  });
}

export interface DataMigrationSummary {
  backup: BackupVerificationResult;
  targetClient: DbAdapter['client'];
  sourceCounts: Record<string, number>;
  targetCountsAfter: Record<string, number>;
  insertedAttempts: Record<string, number>;
}

export async function copySqliteDataToDb(
  sqlitePath: string,
  targetDb: DbAdapter,
  backupsRoot = path.resolve(process.cwd(), 'backups')
): Promise<DataMigrationSummary> {
  // Always take and verify a non-destructive read-only backup before migrating
  const backup = backupSqliteDatabase(sqlitePath, backupsRoot);

  // Run schema migrations on target database safely first
  await runMigrations(targetDb);

  const sourceDb = new DatabaseSync(backup.backupDbPath, { readOnly: true });
  const sourceCounts: Record<string, number> = {};
  const insertedAttempts: Record<string, number> = {};

  try {
    const existingSourceTables = new Set(
      (
        sourceDb
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
          .all() as Array<{ name: string }>
      ).map((r) => r.name)
    );

    await targetDb.transaction(async (tx) => {
      for (const spec of MIGRATION_TABLES) {
        if (!existingSourceTables.has(spec.name)) {
          sourceCounts[spec.name] = 0;
          insertedAttempts[spec.name] = 0;
          continue;
        }

        const rows = sourceDb
          .prepare(`SELECT * FROM "${spec.name}"`)
          .all() as Array<Record<string, unknown>>;
        sourceCounts[spec.name] = rows.length;
        insertedAttempts[spec.name] = 0;

        if (rows.length === 0) continue;

        const columns = Object.keys(rows[0]);
        const colList = columns.map((c) => `"${c}"`).join(', ');
        const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
        const insertSql = `INSERT INTO "${spec.name}" (${colList}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;

        for (const row of rows) {
          const values = convertRowValues(row, columns, spec.booleanColumns);
          const res = await tx.query(insertSql, values);
          insertedAttempts[spec.name] += res.rowCount;
        }
      }
    });
  } finally {
    sourceDb.close();
  }

  // Verify row counts in target database after commit
  const targetCountsAfter: Record<string, number> = {};
  for (const spec of MIGRATION_TABLES) {
    const countRes = await targetDb.query<{ cnt: number | string }>(
      `SELECT COUNT(*) AS cnt FROM "${spec.name}"`
    );
    const count = Number(countRes.rows[0]?.cnt || 0);
    targetCountsAfter[spec.name] = count;
    if (count < (sourceCounts[spec.name] || 0)) {
      throw new Error(
        `MIGRATION_VERIFICATION_FAILED: Table "${spec.name}" target count (${count}) is less than source count (${sourceCounts[spec.name]}).`
      );
    }
  }

  logger.info('migration', 'Verified SQLite -> target database data migration', {
    targetClient: targetDb.client,
    sourceCounts,
    targetCountsAfter,
  });

  return {
    backup,
    targetClient: targetDb.client,
    sourceCounts,
    targetCountsAfter,
    insertedAttempts,
  };
}

export async function migrateSqliteToPostgres(
  sqlitePath = env.sqlitePath,
  databaseUrl = env.databaseUrl
): Promise<DataMigrationSummary> {
  if (!isPostgresUrl(databaseUrl)) {
    throw new Error(
      'MIGRATION_CONFIG_ERROR: A valid postgres:// or postgresql:// DATABASE_URL is required.'
    );
  }

  logger.info('migration', 'Starting safe SQLite to PostgreSQL migration', {
    sqlitePath: path.resolve(sqlitePath),
    target: redactDatabaseUrl(databaseUrl),
  });

  const pgDb = new PostgresAdapter(databaseUrl);
  try {
    return await copySqliteDataToDb(sqlitePath, pgDb);
  } finally {
    await pgDb.close();
  }
}

if (require.main === module) {
  const sqlitePath = process.argv[2] || env.sqlitePath;
  const databaseUrl = process.argv[3] || env.databaseUrl;
  migrateSqliteToPostgres(sqlitePath, databaseUrl)
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('SQLite to PostgreSQL migration failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
