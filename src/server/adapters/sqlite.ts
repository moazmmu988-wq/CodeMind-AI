import { DatabaseSync } from "node:sqlite";
import type { Db, SqlParam } from "./db.ts";

/**
 * node:sqlite adapter (built into Node, no npm dependency).
 * One connection. Every top-level call and every transaction goes through a
 * single FIFO lock, so a transaction that awaits can never have another
 * request's statements interleaved into it.
 */
export function openSqlite(path: string): Db {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  if (path !== ":memory:") raw.exec("PRAGMA journal_mode = WAL;");

  let tail: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const next = tail.then(fn, fn);
    tail = next.catch(() => undefined);
    return next;
  };

  const direct: Db = {
    async exec(sql) { raw.exec(sql); },
    async run(sql, params = []) {
      const r = raw.prepare(sql).run(...(params as SqlParam[] as never[]));
      return { changes: Number(r.changes) };
    },
    async get(sql, params = []) {
      return raw.prepare(sql).get(...(params as never[])) as never;
    },
    async all(sql, params = []) {
      return raw.prepare(sql).all(...(params as never[])) as never;
    },
    async transaction() { throw new Error("nested transactions are not supported"); },
    close() { raw.close(); },
  };

  return {
    exec: (sql) => locked(() => direct.exec(sql)),
    run: (sql, p) => locked(() => direct.run(sql, p)),
    get: (sql, p) => locked(() => direct.get(sql, p)) as never,
    all: (sql, p) => locked(() => direct.all(sql, p)) as never,
    transaction: <T>(fn: (tx: Db) => Promise<T>) =>
      locked(async () => {
        raw.exec("BEGIN IMMEDIATE");
        try {
          const out = await fn(direct);
          raw.exec("COMMIT");
          return out;
        } catch (e) {
          raw.exec("ROLLBACK");
          throw e;
        }
      }),
    close: () => raw.close(),
  };
}
