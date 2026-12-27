/** Made-up players for the demo. They come, stay a while, ask for more time and leave, so the floor never stands still. */

import type { Db } from "./db.ts";
import { end, extend, start, stations } from "./floor.ts";

export const BUSY = { least: 11, most: 17 };
const NAMES =
  "Amira Leo Priya Sam Jun Noah Zoe Mateo Ingrid Kofi Elif Dmitri Hana Tomás Yara Finn Aisha Luca Mei Omar Nadia Theo Chloé Ravi".split(" ");
const MINUTE = 60_000;

/** The public demo keeps only this much of a name, so nobody has to read what a stranger typed. */
export function initial(typed: string): string {
  const letter = /\p{L}/u.exec(typed)?.[0];
  return letter ? `${letter.toUpperCase()}.` : "?";
}

const pick = <T>(from: T[], random: () => number) => from[Math.floor(random() * from.length)]!;

async function look(db: Db, now: Date) {
  const floor = await stations(db, now);
  const busy = floor.flatMap(({ session }) => session ?? []);
  return {
    busy,
    regulars: busy.filter(({ player }) => NAMES.includes(player)),
    // The first free PC is left to the visitor: the demo shows its screen on their phone
    free: floor.filter(({ status }) => status === "free").slice(1),
    absent: NAMES.filter((name) => busy.every(({ player }) => player !== name)),
  };
}

/** One thing happens on the floor. */
export async function guests(db: Db, now: Date, random: () => number = Math.random): Promise<void> {
  const { busy, regulars, free, absent } = await look(db, now);
  const luck = random();
  const lastMinute = regulars.find(({ secondsLeft }) => secondsLeft < 60);
  if (busy.length > BUSY.most) {
    const leaving = regulars.length ? pick(regulars, random) : busy.reduce((a, b) => (a.secondsLeft > b.secondsLeft ? a : b));
    await end(db, now, leaving.id);
  } else if (lastMinute) {
    await extend(db, now, lastMinute.id, 30);
  } else if (free.length && (busy.length < BUSY.least || luck < 0.45)) {
    await start(db, now, pick(free, random).id, pick(absent, random), pick([30, 60, 60, 120], random));
  } else if (regulars.length && luck < 0.8) {
    await end(db, now, pick(regulars, random).id);
  }
}

/** The middle of an evening: everybody came at a different time, and one of them is almost done. */
export async function fill(db: Db, now: Date, random: () => number = Math.random): Promise<void> {
  for (;;) {
    const { busy, free, absent } = await look(db, now);
    if (busy.length >= BUSY.least || !free.length) return;
    const left = busy.some(({ secondsLeft }) => secondsLeft < 300) ? 8 + random() * 110 : 2 + random() * 2.5;
    const booked = [60, 120, 180].find((minutes) => minutes > left)!;
    await start(db, new Date(now.getTime() - (booked - left) * MINUTE), pick(free, random).id, pick(absent, random), booked);
  }
}
