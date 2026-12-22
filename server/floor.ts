/**
 * The rules of the floor: who sits where, until when, and what it costs.
 *
 * A station's status is worked out from the database and the clock each time it is read. Nothing is kept in memory, so
 * any copy of the server can answer and a restart loses nothing.
 */

import { createHash } from "node:crypto";
import { price, type Receipt } from "../shared/price.ts";
import { ENDING_SOON_SECONDS, type Station, type Status } from "../shared/station.ts";
import type { Db, Queryable } from "./db.ts";

export const OFFLINE_AFTER_SECONDS = 15;

export class FloorError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

type StationRow = {
  id: string;
  kind: "pc" | "console";
  cents_per_hour: number;
  last_seen: Date | null;
  session_id: number | null;
  player: string | null;
  ends_at: Date | null;
};

export async function stations(q: Queryable, now: Date, only?: string): Promise<Station[]> {
  const rows = await q.query<StationRow>(
    `SELECT st.id, st.kind, st.cents_per_hour, st.last_seen, se.id AS session_id, se.player, se.ends_at
       FROM stations st
       LEFT JOIN sessions se ON se.station_id = st.id AND se.ended_at IS NULL AND se.ends_at > $1
      WHERE $2::text IS NULL OR st.id = $2
      ORDER BY st.kind DESC, st.id`,
    [now, only ?? null],
  );
  return rows.map((row) => {
    const secondsLeft = row.ends_at ? Math.ceil((row.ends_at.getTime() - now.getTime()) / 1000) : 0;
    return {
      id: row.id,
      kind: row.kind,
      centsPerHour: row.cents_per_hour,
      status: status(row, secondsLeft, now),
      session: row.session_id ? { id: row.session_id, player: row.player ?? "", secondsLeft } : null,
    };
  });
}

function status(row: StationRow, secondsLeft: number, now: Date): Status {
  // A console runs no agent, so nothing can tell whether it is switched on.
  const silent = !row.last_seen || now.getTime() - row.last_seen.getTime() > OFFLINE_AFTER_SECONDS * 1000;
  if (row.kind === "pc" && silent) return "offline";
  if (!secondsLeft) return "free";
  return secondsLeft <= ENDING_SOON_SECONDS ? "ending" : "playing";
}

export async function start(db: Db, now: Date, station: string, player: string, minutes: number): Promise<number> {
  try {
    return await db.tx(async (q) => {
      await closeExpired(q, now, station);
      const [session] = await q.query<{ id: number }>(
        `INSERT INTO sessions (station_id, player, cents_per_hour, started_at, ends_at)
         SELECT id, $2, cents_per_hour, $3, $3::timestamptz + make_interval(mins => $4) FROM stations WHERE id = $1
         RETURNING id`,
        [station, player, now, minutes],
      );
      if (!session) throw new FloorError(404, `There is no station ${station}`);
      await announce(q, station);
      return session.id;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new FloorError(409, `${station} already has a player`);
    throw error;
  }
}

export async function extend(db: Db, now: Date, session: number, minutes: number): Promise<void> {
  await db.tx(async (q) => {
    const [row] = await q.query<{ station_id: string }>(
      `UPDATE sessions SET ends_at = ends_at + make_interval(mins => $2)
        WHERE id = $1 AND ended_at IS NULL AND ends_at > $3 RETURNING station_id`,
      [session, minutes, now],
    );
    if (!row) throw new FloorError(409, "This session is already over");
    await announce(q, row.station_id);
  });
}

type SessionRow = {
  id: number;
  station_id: string;
  cents_per_hour: number;
  started_at: Date;
  ends_at: Date;
  ended_at: Date | null;
};

/** Ends a session and returns the receipt. Pressing the button twice gives the same receipt, not a second charge. */
export async function end(db: Db, now: Date, session: number): Promise<Receipt> {
  return db.tx(async (q) => {
    const [row] = await q.query<SessionRow>("SELECT * FROM sessions WHERE id = $1 FOR UPDATE", [session]);
    if (!row) throw new FloorError(404, "There is no such session");
    return row.ended_at ? price(row.cents_per_hour, row.started_at, row.ended_at) : close(q, row, now);
  });
}

/** Closes sessions whose time is up. SKIP LOCKED lets every copy of the server run this without doing the work twice. */
export async function closeExpired(q: Queryable, now: Date, station?: string): Promise<number> {
  const rows = await q.query<SessionRow>(
    `SELECT * FROM sessions WHERE ended_at IS NULL AND ends_at <= $1 AND ($2::text IS NULL OR station_id = $2)
        FOR UPDATE SKIP LOCKED`,
    [now, station ?? null],
  );
  for (const row of rows) await close(q, row, now);
  return rows.length;
}

async function close(q: Queryable, row: SessionRow, now: Date): Promise<Receipt> {
  const endedAt = row.ends_at < now ? row.ends_at : now;
  const receipt = price(row.cents_per_hour, row.started_at, endedAt);
  await q.query("UPDATE sessions SET ended_at = $2, total_cents = $3 WHERE id = $1", [row.id, endedAt, receipt.totalCents]);
  await announce(q, row.station_id);
  return receipt;
}

/** A machine reports in and learns how many seconds it may stay unlocked. Seconds, because its own clock may be wrong. */
export async function heartbeat(db: Db, now: Date, token: string): Promise<{ station: string; secondsLeft: number }> {
  return db.tx(async (q) => {
    const [row] = await q.query<{ id: string; before: Date | null }>(
      `WITH old AS (SELECT id, last_seen FROM stations WHERE token_hash = $1 FOR UPDATE)
       UPDATE stations st SET last_seen = $2 FROM old WHERE st.id = old.id RETURNING st.id, old.last_seen AS before`,
      [hashToken(token), now],
    );
    if (!row) throw new FloorError(401, "Unknown station token");
    const wasSilent = !row.before || now.getTime() - row.before.getTime() > OFFLINE_AFTER_SECONDS * 1000;
    if (wasSilent) await announce(q, row.id);
    const [station] = await stations(q, now, row.id);
    return { station: row.id, secondsLeft: station?.session?.secondsLeft ?? 0 };
  });
}

export const CHANNEL = "floor";

/** Tells every copy of the server that a station changed. PostgreSQL delivers it only if the transaction commits. */
async function announce(q: Queryable, station: string): Promise<void> {
  await q.query("SELECT pg_notify($1, $2)", [CHANNEL, station]);
}
