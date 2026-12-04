import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { DbAdapter, DbQueryResult } from './types';

function convertPgParamsToSqlite(sql: string, params: unknown[]): { sql: string; params: SQLInputValue[] } {
  const orderedParams: SQLInputValue[] = [];
  const convertedSql = sql.replace(/\$(\d+)/g, (_, indexStr: string) => {
    const idx = Number(indexStr) - 1;
    const raw = params[idx];
    if (typeof raw === 'boolean') {
      orderedParams.push(raw ? 1 : 0);
    } else if (raw === undefined) {
      orderedParams.push(null);
    } else {
      orderedParams.push(raw as SQLInputValue);
    }
    return '?';
  });
  return { sql: convertedSql, params: orderedParams };
}

export class SqliteAdapter implements DbAdapter {
  public readonly client = 'sqlite' as const;
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<DbQueryResult<T>> {
    const { sql: sqliteSql, params: sqliteParams } = convertPgParamsToSqlite(sql, params);
    const trimmed = sqliteSql.trim().toUpperCase();
    const returnsRows =
      trimmed.startsWith('SELECT') ||
      trimmed.startsWith('WITH') ||
      trimmed.includes('RETURNING');

    const stmt = this.db.prepare(sqliteSql);
    if (returnsRows) {
      const rows = stmt.all(...sqliteParams) as T[];
      return { rows, rowCount: rows.length };
    }
    const result = stmt.run(...sqliteParams);
    return { rows: [], rowCount: Number(result.changes || 0) };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
