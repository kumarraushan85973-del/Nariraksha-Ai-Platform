export interface DbQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbQueryExecutor {
  readonly client: 'sqlite' | 'postgres';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<DbQueryResult<T>>;
  exec(sql: string): Promise<void>;
}

export interface DbAdapter extends DbQueryExecutor {
  transaction<T>(fn: (tx: DbQueryExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
