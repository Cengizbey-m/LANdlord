import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db.ts";
import { start, stations } from "../floor.ts";
import { BUSY, fill, guests, initial } from "../guests.ts";
import { at, clear, testFloor } from "./setup.ts";

let db: Db;
let time: Date;

beforeAll(async () => void ({ db } = await testFloor(20, 5)));
beforeEach(async () => {
  await clear(db);
  time = at("19:00:00");
});
afterAll(() => db.close());

/** Always the same "random" numbers, so a failure can be repeated. */
function dice(seed = 7) {
  return () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
}
const floor = async () => {
  await db.query("UPDATE stations SET last_seen = $1 WHERE kind = 'pc'", [time]);
  return stations(db, time);
};
const busy = async () => (await floor()).filter((station) => station.session);
async function evening(steps: number, each: () => unknown = () => undefined) {
  const random = dice();
  for (let i = 0; i < steps; i++) {
    time = new Date(time.getTime() + 10_000);
    await floor();
    await guests(db, time, random);
    await each();
  }
}

describe("the made-up guests of the demo", () => {
  it("are already there when the evening opens, and one is almost done", async () => {
    await floor();
    await fill(db, time, dice());
    const playing = await busy();
    expect(playing).toHaveLength(BUSY.least);
    expect(new Set(playing.map(({ session }) => session?.player)).size).toBe(BUSY.least);
    expect(new Set(playing.map(({ session }) => session?.secondsLeft)).size).toBe(BUSY.least);
    expect(playing.filter(({ status }) => status === "ending")).toHaveLength(1);
  });

  it("come and go without emptying or filling the floor", async () => {
    await floor();
    await fill(db, time, dice());
    const counts = new Set<number>();
    const players = new Set<string>();
    await evening(200, async () => {
      const playing = await busy();
      counts.add(playing.length);
      for (const { session } of playing) players.add(session!.player);
    });
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(BUSY.least - 1);
    expect(Math.max(...counts)).toBeLessThanOrEqual(BUSY.most + 1);
    expect(counts.size).toBeGreaterThan(3);
    expect(players.size).toBeGreaterThan(BUSY.most);
  });

  it("ask for more time in the last minute, not earlier", async () => {
    await floor();
    await fill(db, time, dice());
    let before = await busy();
    const extended: number[] = [];
    await evening(300, async () => {
      const now = await busy();
      for (const { session } of now) {
        const then = before.find((station) => station.session?.id === session!.id)?.session;
        if (then && session!.secondsLeft > then.secondsLeft) extended.push(then.secondsLeft);
      }
      before = now;
    });
    expect(extended.length).toBeGreaterThan(0);
    expect(Math.max(...extended)).toBeLessThanOrEqual(70);
  });

  it("leave the first free PC to the visitor, and a visitor's session alone", async () => {
    await start(db, time, "pc-03", initial("Muhammed"), 60);
    await evening(100, async () => {
      const all = await stations(db, time);
      expect(all.find(({ id }) => id === "pc-01")?.session).toBeNull();
      expect(all.find(({ id }) => id === "pc-03")?.session?.player).toBe("M.");
    });
  });

  it("make room again when somebody has filled every seat for half a day", async () => {
    for (const { id } of await floor()) await start(db, time, id, "X.", 720);
    await evening(12);
    expect((await busy()).length).toBeLessThanOrEqual(BUSY.most);
  });
});

describe("a name that a visitor types", () => {
  it("is cut to its first letter, so nobody reads what a stranger wrote", () => {
    expect(["Muhammed", " élodie ", "<b>hi</b>", "李雷", "123", "!?"].map(initial)).toEqual(["M.", "É.", "B.", "李.", "?", "?"]);
  });
});
