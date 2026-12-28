import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { Answer, FloorMessage } from "../../shared/station.ts";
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

const open = (first: string, server = app) => {
  const socket = new WebSocket(`ws://127.0.0.1:${(server.server.address() as AddressInfo).port}/live`);
  const messages: FloorMessage[] = [];
  const answers: Answer[] = [];
  let closed = 0;
  socket.on("open", () => socket.send(first));
  socket.on("message", (data) => {
    const message = JSON.parse(String(data)) as FloorMessage | Answer;
    if ("status" in message) answers.push(message);
    else messages.push(message);
  });
  socket.on("close", (code) => (closed = code));
  return { socket, messages, answers, closed: () => closed };
};

describe("the live feed", () => {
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

describe("a copy of the public demo, which shares no database with the others", () => {
  const start = (id: number, player: string) => JSON.stringify({ id, path: "/api/stations/pc-01/sessions", body: { player, minutes: 60 } });
  let demo: FastifyInstance;
  beforeAll(async () => {
    demo = await buildApp({ db, staffToken: STAFF, now: () => time, copy: "one" });
    await demo.listen({ port: 0, host: "127.0.0.1" });
  });
  afterAll(() => demo.close());

  it("says which one it is and takes commands over the live connection, so a page stays with it", async () => {
    const { socket, messages, answers } = open(STAFF, demo);
    await expect.poll(() => messages.length).toBe(1);
    expect(messages[0]).toMatchObject({ full: true, copy: "one" });
    socket.send(start(1, "Amira"));
    socket.send(start(2, "Leo"));
    await expect.poll(() => answers.length).toBe(2);
    expect(answers.map(({ id }) => id).sort()).toEqual([1, 2]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(answers.find(({ status }) => status === 409)!.text).toContain("pc-01 already has a player");
    socket.close();
  });

  it("hangs up on somebody who talks nonsense", async () => {
    const { socket, messages, closed } = open(STAFF, demo);
    await expect.poll(() => messages.length).toBe(1);
    socket.send("nonsense");
    await expect.poll(closed).toBe(1003);
  });

  it("has nothing to say about the screens of another copy", async () => {
    const ask = async (server: FastifyInstance, query: string) => (await server.inject(`/api/kiosk/pc-01${query}`)).statusCode;
    expect([await ask(demo, "?copy=two"), await ask(demo, "?copy=one"), await ask(demo, "")]).toEqual([204, 200, 200]);
    expect(await ask(app, "?copy=two")).toBe(200);
  });

  it("is the only one that listens to commands there", async () => {
    const { socket, messages, answers } = open(STAFF);
    await expect.poll(() => messages.length).toBe(1);
    socket.send(start(1, "Amira"));
    await call("POST", "/api/heartbeat", undefined, token("pc-02"));
    await expect.poll(() => messages.length).toBe(2);
    expect([answers, messages[0]!.copy, await db.query("SELECT player FROM sessions")]).toEqual([[], undefined, []]);
    socket.close();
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

  it("may be kept for a year if the name of the file changes with its content", async () => {
    const webDir = mkdtempSync(join(tmpdir(), "landlord-"));
    mkdirSync(join(webDir, "assets"));
    for (const file of ["index.html", "assets/index-B1x2.js"]) writeFileSync(join(webDir, file), "hello");
    const site = await buildApp({ db, staffToken: STAFF, webDir });
    const kept = async (path: string) => (await site.inject(path)).headers["cache-control"];
    expect(await kept("/assets/index-B1x2.js")).toBe("public, max-age=31536000, s-maxage=31536000, immutable");
    expect([await kept("/"), await kept("/kiosk/pc-01")]).toEqual(["public, max-age=0", "public, max-age=0"]);
    await site.close();
  });
});
