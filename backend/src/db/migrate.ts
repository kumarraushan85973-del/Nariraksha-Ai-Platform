import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../config/logger';
import { getDb } from './index';
import type { DbAdapter } from './types';

export async function runMigrations(db: DbAdapter = getDb()): Promise<void> {
  const migrationDir = path.resolve(__dirname, '..', '..', 'migrations', db.client);
  const files = fs
    .readdirSync(migrationDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    let alreadyApplied = false;
    try {
      const existing = await db.query<{ version: string }>(
        'SELECT version FROM schema_migrations WHERE version = $1',
        [file]
      );
      alreadyApplied = existing.rows.length > 0;
    } catch {
      alreadyApplied = false;
    }

    if (alreadyApplied) {
      continue;
    }

    const fullPath = path.join(migrationDir, file);
    const sql = fs.readFileSync(fullPath, 'utf-8');
    await db.exec(sql);

    await db.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
    logger.info('migration', `Applied migration ${file}`, { client: db.client });
  }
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
