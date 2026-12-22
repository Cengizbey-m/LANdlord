/** One small database interface with two backends: a PostgreSQL server, or PostgreSQL inside this process for demos and tests. */

import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

type Row = Record<string, unknown>;

export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  tx<T>(work: (q: Queryable) => Promise<T>): Promise<T>;
  /** Calls back with every NOTIFY payload. An empty payload means messages may have been missed. */
  listen(channel: string, onMessage: (payload: string) => void): Promise<void>;
  close(): Promise<void>;
}

const RECONNECT_MS = 1000;

export function connect(url: string, log: (error: Error) => void = console.error): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on("error", log); // an idle connection that drops must not take the process down
  const listeners: pg.Client[] = [];
  let closing = false;

  const on = (client: pg.Pool | pg.PoolClient): Queryable => ({
    query: async <T>(sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as T[],
    exec: async (sql) => void (await client.query(sql)),
  });

  async function listen(channel: string, onMessage: (payload: string) => void): Promise<void> {
    const client = new pg.Client({ connectionString: url });
    client.on("notification", (message) => onMessage(message.payload ?? ""));
    client.on("error", log);
    client.on("end", () => {
      if (!closing) setTimeout(() => void again(), RECONNECT_MS);
    });
    const again = async () => {
      try {
        await listen(channel, onMessage);
        onMessage("");
      } catch (error) {
        log(error as Error);
        if (!closing) setTimeout(() => void again(), RECONNECT_MS);
      }
    };
    await client.connect();
    await client.query(`LISTEN ${pg.escapeIdentifier(channel)}`);
    listeners.push(client);
  }

  return {
    ...on(pool),
    listen,
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(on(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      closing = true;
      await Promise.all(listeners.map((client) => client.end()));
      await pool.end();
    },
  };
}

/** PostgreSQL compiled to WebAssembly: nothing to install, same SQL. One connection, so not for production. */
export async function embedded(): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = await PGlite.create();
  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await lite.query<T>(sql, params)).rows,
    exec: async (sql) => void (await lite.exec(sql)),
    tx: (work) =>
      lite.transaction((t) =>
        work({
          query: async <T>(sql: string, params: unknown[] = []) => (await t.query<T>(sql, params)).rows,
          exec: async (sql) => void (await t.exec(sql)),
        }),
      ) as Promise<never>,
    listen: async (channel, onMessage) => void (await lite.listen(channel, onMessage)),
    close: () => lite.close(),
  };
}

const MIGRATIONS = new URL("./migrations/", import.meta.url);

/** Applies new migration files in order. The lock lets several copies of the server start at once. */
export async function migrate(db: Db): Promise<string[]> {
  const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql")).sort();
  return db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(4242)");
    await q.exec("CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await q.query<{ name: string }>("SELECT name FROM migrations")).map((row) => row.name));
    const fresh = files.filter((name) => !done.has(name));
    for (const name of fresh) {
      await q.exec(await readFile(new URL(name, MIGRATIONS), "utf8"));
      await q.query("INSERT INTO migrations (name) VALUES ($1)", [name]);
    }
    return fresh;
  });
}
