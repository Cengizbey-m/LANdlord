import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { FloorMessage } from "../../shared/station.ts";
import { buildApp } from "../app.ts";
import type { Db } from "../db.ts";
import { at, clear, testFloor } from "./setup.ts";

const STAFF = "a-long-staff-token";
let db: Db;
let token: (station: string) => string;
let app: FastifyInstance;
let time = at("12:00:00");

beforeAll(async () => {
  ({ db, token } = await testFloor());
  app = await buildApp({ db, staffToken: STAFF, now: () => time });
  await app.listen({ port: 0, host: "127.0.0.1" });
});
beforeEach(async () => {
  time = at("12:00:00");
  await clear(db);
});
afterAll(async () => {
  await app.close();
  await db.close();
});

const call = (method: "GET" | "POST", url: string, payload?: object, as = STAFF) =>
  app.inject({ method, url, payload, headers: as ? { authorization: `Bearer ${as}` } : {} });

describe("the counter", () => {
  it("starts, extends and ends a session", async () => {
    const started = await call("POST", "/api/stations/pc-01/sessions", { player: " Amira ", minutes: 60 });
    expect(started.statusCode).toBe(201);
    const { session } = started.json<{ session: number }>();
    expect((await call("POST", `/api/sessions/${session}/extend`, { minutes: 30 })).statusCode).toBe(204);
    time = at("13:15:00");
    expect((await call("POST", `/api/sessions/${session}/end`)).json()).toMatchObject({ minutes: 75, totalCents: 1130 });
  });

  it("can be told to keep only a part of the names", async () => {
    const discreet = await buildApp({ db, staffToken: STAFF, now: () => time, playerName: (typed) => typed.slice(0, 1) });
    const headers = { authorization: `Bearer ${STAFF}` };
    await discreet.inject({ method: "POST", url: "/api/stations/pc-02/sessions", payload: { player: " Amira", minutes: 60 }, headers });
    expect(await db.query("SELECT player FROM sessions")).toEqual([{ player: "A" }]);
    await discreet.close();
  });

  it("is told when the station is taken", async () => {
    await call("POST", "/api/stations/pc-01/sessions", { player: "Amira", minutes: 60 });
    const second = await call("POST", "/api/stations/pc-01/sessions", { player: "Sam", minutes: 60 });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ message: "pc-01 already has a player" });
  });

  it.each([
    ["no player", { minutes: 60 }],
    ["a blank player", { player: "  ", minutes: 60 }],
    ["too little time", { player: "Amira", minutes: 5 }],
    ["a whole week", { player: "Amira", minutes: 10_080 }],
  ])("refuses %s", async (_, body) => {
    expect((await call("POST", "/api/stations/pc-01/sessions", body)).statusCode).toBe(400);
    expect(await db.query("SELECT 1 FROM sessions")).toEqual([]);
  });

  it("does not let the request choose the price", async () => {
    await call("POST", "/api/stations/pc-01/sessions", { player: "Amira", minutes: 60, centsPerHour: 1 });
    expect(await db.query("SELECT cents_per_hour FROM sessions")).toEqual([{ cents_per_hour: 800 }]);
  });

  it("is closed to anyone without the staff token, machines included", async () => {
    for (const as of ["", "wrong", token("pc-01")]) {
      expect((await call("GET", "/api/stations", undefined, as)).statusCode).toBe(401);
      expect((await call("POST", "/api/stations/pc-01/sessions", { player: "Sam", minutes: 60 }, as)).statusCode).toBe(401);
    }
  });
});

describe("the kiosk screen", () => {
  it("shows the time left and never the player's name", async () => {
    await call("POST", "/api/stations/pc-01/sessions", { player: "Amira", minutes: 60 });
    const answer = await call("GET", "/api/kiosk/pc-01", undefined, "");
    expect(answer.json()).toEqual({ id: "pc-01", centsPerHour: 800, secondsLeft: 3600 });
    expect((await call("GET", "/api/kiosk/pc-99", undefined, "")).statusCode).toBe(404);
  });
});

describe("the live feed", () => {
  const open = (first: string) => {
    const socket = new WebSocket(`ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/live`);
    const messages: FloorMessage[] = [];
    let closed = 0;
    socket.on("open", () => socket.send(first));
    socket.on("message", (data) => messages.push(JSON.parse(String(data)) as FloorMessage));
    socket.on("close", (code) => (closed = code));
    return { socket, messages, closed: () => closed };
  };

  it("sends the whole floor first and then every change", async () => {
    const { socket, messages } = open(STAFF);
    await expect.poll(() => messages.length).toBe(1);
    expect(messages[0]).toMatchObject({ full: true });
    expect(messages[0]!.stations).toHaveLength(4);
    await call("POST", "/api/heartbeat", undefined, token("pc-02"));
    await expect.poll(() => messages.length).toBe(2);
    expect(messages[1]).toMatchObject({ full: false, stations: [{ id: "pc-02", status: "free" }] });
    socket.close();
  });

  it("notices a machine that went silent", async () => {
    await call("POST", "/api/heartbeat", undefined, token("pc-02"));
    const { socket, messages } = open(STAFF);
    await expect.poll(() => messages.length).toBe(1);
    time = at("12:00:20");
    await app.tick();
    await expect.poll(() => messages.at(-1)?.stations.find((s) => s.id === "pc-02")?.status).toBe("offline");
    socket.close();
  });

  it("closes the door on a wrong token", async () => {
    const { messages, closed } = open("guess");
    await expect.poll(closed).toBe(4401);
    expect(messages).toEqual([]);
  });
});

describe("operations", () => {
  it("reports the floor as Prometheus metrics", async () => {
    await call("POST", "/api/stations/console-1/sessions", { player: "Leo", minutes: 60 });
    const { body } = await call("GET", "/metrics", undefined, "");
    expect(body).toContain('landlord_stations{status="playing"} 1');
    expect(body).toContain('landlord_stations{status="offline"} 3');
    expect(body).toContain('route="/api/stations/:id/sessions"');
  });

  it("stops being ready before it shuts down, while it stays alive", async () => {
    expect((await call("GET", "/readyz", undefined, "")).statusCode).toBe(200);
    const leaving = await buildApp({ db, staffToken: STAFF });
    leaving.drain();
    expect((await leaving.inject("/readyz")).statusCode).toBe(503);
    expect((await leaving.inject("/healthz")).statusCode).toBe(200);
    await leaving.close();
  });
});

describe("every answer", () => {
  it("forbids foreign scripts, frames and guessed file types", async () => {
    const { headers } = await call("GET", "/healthz");
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["content-security-policy"]).not.toContain("unsafe");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
  });
});
