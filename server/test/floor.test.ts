import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Db, migrate } from "../db.ts";
import { CHANNEL, closeExpired, end, extend, heartbeat, start, stations } from "../floor.ts";
import { at, clear, testFloor } from "./setup.ts";

let db: Db;
let token: (station: string) => string;
beforeAll(async () => void ({ db, token } = await testFloor()));
beforeEach(() => clear(db));
afterAll(() => db.close());

const look = async (station: string, time: string) => (await stations(db, at(time), station))[0]!;

describe("a session", () => {
  it("shows who is playing and for how long", async () => {
    await heartbeat(db, at("12:00:00"), token("pc-01"));
    await start(db, at("12:00:00"), "pc-01", "Amira", 60);
    const station = await look("pc-01", "12:00:10");
    expect(station.status).toBe("playing");
    expect(station.session).toMatchObject({ player: "Amira", secondsLeft: 3590 });
  });

  it("warns when five minutes are left", async () => {
    await start(db, at("12:00:00"), "console-1", "Leo", 60);
    expect((await look("console-1", "12:54:59")).status).toBe("playing");
    expect((await look("console-1", "12:55:00")).status).toBe("ending");
  });

  it("can be extended while it runs, and not afterwards", async () => {
    const session = await start(db, at("12:00:00"), "console-1", "Leo", 30);
    await extend(db, at("12:20:00"), session, 30);
    expect((await look("console-1", "12:20:00")).session?.secondsLeft).toBe(40 * 60);
    await expect(extend(db, at("13:00:01"), session, 30)).rejects.toMatchObject({ statusCode: 409 });
  });

  it("is charged once, even if the button is pressed twice", async () => {
    const session = await start(db, at("12:00:00"), "pc-01", "Amira", 60);
    const receipt = await end(db, at("12:45:00"), session);
    expect(receipt).toMatchObject({ minutes: 45, totalCents: 678 });
    expect(await end(db, at("12:50:00"), session)).toEqual(receipt);
  });

  it("keeps the price it started with", async () => {
    const session = await start(db, at("12:00:00"), "pc-01", "Amira", 60);
    await db.query("UPDATE stations SET cents_per_hour = 1600");
    expect((await end(db, at("13:00:00"), session)).subtotalCents).toBe(800);
  });
});

describe("two people pressing start", () => {
  it("gives the station to exactly one of them", async () => {
    const both = await Promise.allSettled([
      start(db, at("12:00:00"), "pc-02", "Priya", 60),
      start(db, at("12:00:00"), "pc-02", "Sam", 60),
    ]);
    expect(both.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    const lost = both.find((result) => result.status === "rejected");
    expect(lost?.reason).toMatchObject({ statusCode: 409, message: "pc-02 already has a player" });
  });

  it("says so when the station does not exist", async () => {
    await expect(start(db, at("12:00:00"), "pc-99", "Sam", 60)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("time running out", () => {
  it("closes the session at its end time, not at the time of the check", async () => {
    await start(db, at("12:00:00"), "pc-01", "Amira", 60);
    expect(await closeExpired(db, at("15:00:00"))).toBe(1);
    const [row] = await db.query<{ ended_at: Date; total_cents: number }>("SELECT ended_at, total_cents FROM sessions");
    expect(row).toEqual({ ended_at: at("13:00:00"), total_cents: 904 });
    expect(await closeExpired(db, at("15:00:00"))).toBe(0);
  });

  it("frees the station for the next player right away", async () => {
    await start(db, at("12:00:00"), "pc-01", "Amira", 60);
    await start(db, at("13:00:00"), "pc-01", "Jun", 60);
    expect((await look("pc-01", "13:00:00")).session?.player).toBe("Jun");
  });
});

describe("a machine", () => {
  it("is offline until it reports in, and again after fifteen silent seconds", async () => {
    expect((await look("pc-01", "12:00:00")).status).toBe("offline");
    await heartbeat(db, at("12:00:00"), token("pc-01"));
    expect((await look("pc-01", "12:00:15")).status).toBe("free");
    expect((await look("pc-01", "12:00:16")).status).toBe("offline");
  });

  it("learns how many seconds it may stay unlocked", async () => {
    expect(await heartbeat(db, at("12:00:00"), token("pc-01"))).toEqual({ station: "pc-01", secondsLeft: 0 });
    await start(db, at("12:00:00"), "pc-01", "Amira", 15);
    expect((await heartbeat(db, at("12:10:00"), token("pc-01"))).secondsLeft).toBe(300);
  });

  it("is turned away without its token", async () => {
    await expect(heartbeat(db, at("12:00:00"), "guess")).rejects.toMatchObject({ statusCode: 401 });
    const stored = await db.query<{ token_hash: string }>("SELECT token_hash FROM stations WHERE id = 'pc-01'");
    expect(stored[0]?.token_hash).not.toContain(token("pc-01"));
  });
});

describe("the database", () => {
  it("announces a change only after it is committed", async () => {
    const heard: string[] = [];
    await db.listen(CHANNEL, (station) => heard.push(station));
    await start(db, at("12:00:00"), "pc-01", "Amira", 60);
    await start(db, at("12:00:00"), "pc-01", "Sam", 60).catch(() => undefined);
    await expect.poll(() => heard).toEqual(["pc-01"]);
  });

  it("applies each migration once", async () => {
    expect(await migrate(db)).toEqual([]);
  });
});
