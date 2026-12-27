import { connect, type Db, embedded, migrate } from "../db.ts";
import { seed } from "../seed.ts";

/** A migrated floor, by default with three PCs and one console. CI runs the same tests against a real PostgreSQL server. */
export async function testFloor(pcs = 3, consoles = 1): Promise<{ db: Db; token: (station: string) => string }> {
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? connect(url) : await embedded();
  if (url) await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await migrate(db);
  const machines = new Map((await seed(db, pcs, consoles)).map(({ station, token }) => [station, token]));
  return { db, token: (station) => machines.get(station) ?? "unknown" };
}

export async function clear(db: Db): Promise<void> {
  await db.exec("TRUNCATE sessions; UPDATE stations SET last_seen = NULL, cents_per_hour = 800");
}

export const at = (time: string) => new Date(`2026-12-20T${time}Z`);
