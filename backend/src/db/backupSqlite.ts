import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from '../config/env';

export const EXPORT_TABLE_ORDER = [
  'schema_migrations',
  'users',
  'user_settings',
  'trusted_contacts',
  'locations',
  'voice_sessions',
  'detection_events',
  'emergency_alerts',
  'alert_deliveries',
  'emergency_evidence',
  'emergency_location_updates',
  'messages',
  'message_delivery_events',
  'sandbox_inbox',
  'system_logs',
] as const;

export interface BackupVerificationResult {
  sourcePath: string;
  backupDir: string;
  backupDbPath: string;
  exportJsonPath: string;
  manifestPath: string;
  backupDbSha256: string;
  exportJsonSha256: string;
  integrityCheck: string;
  foreignKeyViolations: number;
  tableCounts: Record<string, number>;
  createdAt: string;
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function getTableSet(db: DatabaseSync): Set<string> {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

export function backupSqliteDatabase(
  sqlitePath = env.sqlitePath,
  backupsRoot = path.resolve(process.cwd(), 'backups')
): BackupVerificationResult {
  const resolvedSource = path.resolve(sqlitePath);
  if (!fs.existsSync(resolvedSource)) {
    throw new Error(`SQLITE_BACKUP_ERROR: Source database file not found at ${resolvedSource}`);
  }

  const sourceDb = new DatabaseSync(resolvedSource, { readOnly: true });
  try {
    const srcIntegrity = sourceDb.prepare('PRAGMA integrity_check').all() as Array<{
      integrity_check: string;
    }>;
    if (srcIntegrity[0]?.integrity_check !== 'ok') {
      throw new Error(
        `SQLITE_BACKUP_ERROR: Source database failed PRAGMA integrity_check: ${JSON.stringify(srcIntegrity)}`
      );
    }

    const srcFkViolations = sourceDb.prepare('PRAGMA foreign_key_check').all();
    if (srcFkViolations.length > 0) {
      throw new Error(
        `SQLITE_BACKUP_ERROR: Source database has ${srcFkViolations.length} foreign key violation(s).`
      );
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = path.join(path.resolve(backupsRoot), `sqlite-backup-${stamp}`);
    fs.mkdirSync(backupDir, { recursive: true });

    const backupDbPath = path.join(backupDir, 'nariraksha-backup.db');
    const escapedPath = backupDbPath.replace(/'/g, "''");
    sourceDb.exec(`VACUUM INTO '${escapedPath}';`);

    const sourceTables = getTableSet(sourceDb);
    const sourceCounts: Record<string, number> = {};
    const exportedTables: Record<string, unknown[]> = {};

    for (const table of EXPORT_TABLE_ORDER) {
      if (!sourceTables.has(table)) continue;
      const rows = sourceDb.prepare(`SELECT * FROM "${table}"`).all();
      sourceCounts[table] = rows.length;
      exportedTables[table] = rows;
    }

    // Also include any unexpected user tables if present
    for (const table of sourceTables) {
      if (!(table in exportedTables)) {
        const rows = sourceDb.prepare(`SELECT * FROM "${table}"`).all();
        sourceCounts[table] = rows.length;
        exportedTables[table] = rows;
      }
    }

    // Verify the generated SQLite snapshot independently before writing manifest
    const verifyDb = new DatabaseSync(backupDbPath, { readOnly: true });
    let verifyIntegrityOk = 'unknown';
    let verifyFkViolations: unknown[] = [];
    try {
      const verifyIntegrity = verifyDb.prepare('PRAGMA integrity_check').all() as Array<{
        integrity_check: string;
      }>;
      verifyIntegrityOk = verifyIntegrity[0]?.integrity_check || 'unknown';
      if (verifyIntegrityOk !== 'ok') {
        throw new Error(`Backup verification failed PRAGMA integrity_check: ${verifyIntegrityOk}`);
      }

      verifyFkViolations = verifyDb.prepare('PRAGMA foreign_key_check').all();
      if (verifyFkViolations.length > 0) {
        throw new Error(
          `Backup verification found ${verifyFkViolations.length} foreign key violation(s).`
        );
      }

      for (const [table, expectedCount] of Object.entries(sourceCounts)) {
        const actual = verifyDb
          .prepare(`SELECT COUNT(*) AS cnt FROM "${table}"`)
          .get() as { cnt: number };
        if (Number(actual.cnt) !== expectedCount) {
          throw new Error(
            `Backup row-count mismatch for table "${table}": expected ${expectedCount}, got ${actual.cnt}`
          );
        }
      }
    } finally {
      verifyDb.close();
    }

    const createdAt = new Date().toISOString();
    const exportJsonPath = path.join(backupDir, 'nariraksha-export.json');
    fs.writeFileSync(
      exportJsonPath,
      JSON.stringify(
        {
          exportedAt: createdAt,
          sourceDatabase: resolvedSource,
          tableCounts: sourceCounts,
          tables: exportedTables,
        },
        null,
        2
      ),
      'utf-8'
    );

    const backupDbSha256 = sha256File(backupDbPath);
    const exportJsonSha256 = sha256File(exportJsonPath);
    const manifestPath = path.join(backupDir, 'manifest.json');

    const result: BackupVerificationResult = {
      sourcePath: resolvedSource,
      backupDir,
      backupDbPath,
      exportJsonPath,
      manifestPath,
      backupDbSha256,
      exportJsonSha256,
      integrityCheck: verifyIntegrityOk,
      foreignKeyViolations: verifyFkViolations.length,
      tableCounts: sourceCounts,
      createdAt,
    };

    fs.writeFileSync(manifestPath, JSON.stringify(result, null, 2), 'utf-8');
    return result;
  } finally {
    sourceDb.close();
  }
}

if (require.main === module) {
  const cliPath = process.argv[2] || env.sqlitePath;
  const outRoot = process.argv[3] || path.resolve(process.cwd(), 'backups');
  const result = backupSqliteDatabase(cliPath, outRoot);
  console.log(JSON.stringify(result, null, 2));
}
