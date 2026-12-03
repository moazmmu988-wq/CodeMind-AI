// Storage port. Services depend only on this interface. All methods are async
// so a Cloudflare D1 adapter can implement it later without touching services.
export type SqlParam = string | number | null | bigint;

export interface Db {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  get<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  /** Runs fn atomically. Rolls back if fn throws. fn receives a handle bound to the transaction. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): void;
}
