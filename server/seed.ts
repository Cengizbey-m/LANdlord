import { randomBytes } from "node:crypto";
import type { Queryable } from "./db.ts";
import { hashToken } from "./floor.ts";

/** Adds the stations that do not exist yet and returns the tokens of the new machines. Only their hashes are stored. */
export async function seed(q: Queryable, pcs = 20, consoles = 5): Promise<{ station: string; token: string }[]> {
  const created: { station: string; token: string }[] = [];
  for (let n = 1; n <= pcs; n++) {
    const station = `pc-${String(n).padStart(2, "0")}`;
    const token = randomBytes(24).toString("base64url");
    const added = await q.query(
      "INSERT INTO stations (id, kind, cents_per_hour, token_hash) VALUES ($1, 'pc', 800, $2) ON CONFLICT DO NOTHING RETURNING id",
      [station, hashToken(token)],
    );
    if (added.length) created.push({ station, token });
  }
  for (let n = 1; n <= consoles; n++) {
    await q.query("INSERT INTO stations (id, kind, cents_per_hour) VALUES ($1, 'console', 1000) ON CONFLICT DO NOTHING", [
      `console-${n}`,
    ]);
  }
  return created;
}
