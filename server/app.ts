import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import staticFiles from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import { type Answer, type FloorMessage, type KioskState, type Order, SIGNED_OUT } from "../shared/station.ts";
import type { Db } from "./db.ts";
import { CHANNEL, closeExpired, end, extend, FloorError, hashToken, heartbeat, start, stations } from "./floor.ts";
import { createMetrics } from "./metrics.ts";

export type Options = {
  db: Db;
  staffToken: string;
  now?: () => Date;
  webDir?: string;
  logger?: boolean;
  /** How much of a typed name is kept. Everything, unless strangers are doing the typing. */
  playerName?: (typed: string) => string;
  /**
   * The name of this copy of the public demo. Its copies have no database in common, and the host asks any of them. So a page
   * stays with the one that shows it the floor: it sends its commands over the live connection, and its screens look for that copy.
   */
  copy?: string;
};

const id = { type: "integer", minimum: 1 } as const;
const minutes = { type: "integer", minimum: 15, maximum: 720 } as const;
const SIGN_IN_MS = 3000;
const NONSENSE = 1003; // the WebSocket close code for data nobody can use
const KEEP = "public, max-age=31536000, s-maxage=31536000, immutable";
const HEADERS = {
  "content-security-policy":
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

declare module "fastify" {
  interface FastifyInstance {
    /** Closes expired sessions and sends everyone the whole floor. main.ts calls it every few seconds. */
    tick(): Promise<void>;
    /** Makes the readiness check fail, so no new traffic arrives while the last requests finish. */
    drain(): void;
  }
}

export async function buildApp(options: Options): Promise<FastifyInstance> {
  const { db, staffToken, now = () => new Date(), webDir, logger = false, playerName = (typed) => typed, copy } = options;
  const app = Fastify({ logger });
  const metrics = createMetrics(db, now);
  const screens = new Set<WebSocket>();
  let draining = false;

  // Compared as hashes of equal length, so the time it takes says nothing about the token.
  const isStaff = (token: string) => timingSafeEqual(Buffer.from(hashToken(token)), Buffer.from(hashToken(staffToken)));
  const bearer = (request: FastifyRequest) => request.headers.authorization?.replace(/^Bearer /, "") ?? "";
  const staffOnly = {
    onRequest: async (request: FastifyRequest) => {
      if (!isStaff(bearer(request))) throw new FloorError(401, "Staff only");
    },
  };

  async function push(to: Iterable<WebSocket>, station?: string): Promise<void> {
    const message: FloorMessage = { full: !station, stations: await stations(db, now(), station), copy };
    const text = JSON.stringify(message);
    for (const screen of to) if (screen.readyState === screen.OPEN) screen.send(text);
  }
  /** A command over the live connection is a request like any other from here on. */
  async function obey(screen: WebSocket, data: Buffer): Promise<void> {
    const { id, path, body } = JSON.parse(data.toString()) as Order;
    const reply = await app.inject({ method: "POST", url: path, payload: body, headers: { authorization: `Bearer ${staffToken}` } });
    screen.send(JSON.stringify({ id, status: reply.statusCode, text: reply.payload } satisfies Answer));
  }
  const pushAll = (station?: string) => (screens.size ? push(screens, station) : Promise.resolve());

  await app.register(websocket, { options: { maxPayload: 1024 } });
  app.addHook("onResponse", async (request, reply) => metrics.observe(request, reply));
  app.addHook("onRequest", async (_, reply) => void reply.headers(HEADERS));

  app.get("/api/stations", staffOnly, () => stations(db, now()));

  app.post<{ Params: { id: string }; Body: { player: string; minutes: number } }>(
    "/api/stations/:id/sessions",
    {
      ...staffOnly,
      schema: {
        body: {
          type: "object",
          required: ["player", "minutes"],
          additionalProperties: false,
          properties: { player: { type: "string", minLength: 1, maxLength: 40, pattern: "\\S" }, minutes },
        },
      },
    },
    async (request, reply) => {
      const { player, minutes } = request.body;
      return reply.code(201).send({ session: await start(db, now(), request.params.id, playerName(player.trim()), minutes) });
    },
  );

  app.post<{ Params: { id: number }; Body: { minutes: number } }>(
    "/api/sessions/:id/extend",
    {
      ...staffOnly,
      schema: {
        params: { type: "object", properties: { id } },
        body: { type: "object", required: ["minutes"], additionalProperties: false, properties: { minutes } },
      },
    },
    async (request, reply) => {
      await extend(db, now(), request.params.id, request.body.minutes);
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { id: number } }>(
    "/api/sessions/:id/end",
    { ...staffOnly, schema: { params: { type: "object", properties: { id } } } },
    (request) => end(db, now(), request.params.id),
  );

  app.post("/api/heartbeat", (request) => heartbeat(db, now(), bearer(request)));

  // The kiosk screen is public, so it learns the time and the price but never the player's name.
  app.get<{ Params: { id: string }; Querystring: { copy?: string } }>("/api/kiosk/:id", async (request, reply) => {
    if (copy && request.query.copy && request.query.copy !== copy) return reply.code(204).send();
    const [station] = await stations(db, now(), request.params.id);
    if (!station) throw new FloorError(404, "There is no such station");
    const { id, centsPerHour, session } = station;
    return { id, centsPerHour, secondsLeft: session?.secondsLeft ?? 0 } satisfies KioskState;
  });

  // Browsers cannot send headers with a WebSocket, so the first message is the staff token.
  app.get("/live", { websocket: true }, (screen) => {
    const timer = setTimeout(() => screen.close(SIGNED_OUT, "sign in first"), SIGN_IN_MS);
    screen.once("message", (data: Buffer) => {
      clearTimeout(timer);
      if (!isStaff(data.toString())) return screen.close(SIGNED_OUT, "wrong token");
      screens.add(screen);
      push([screen]).catch((error: unknown) => app.log.error(error));
      if (copy) screen.on("message", (order: Buffer) => void obey(screen, order).catch(() => screen.close(NONSENSE, "no command")));
    });
    screen.on("close", () => {
      clearTimeout(timer);
      screens.delete(screen);
    });
  });

  app.get("/healthz", () => ({ status: "ok" }));
  app.get("/readyz", async (_, reply) => {
    if (draining) return reply.code(503).send({ status: "draining" });
    await db.query("SELECT 1");
    return { status: "ready" };
  });
  app.get("/metrics", async (_, reply) => reply.type(metrics.contentType).send(await metrics.text()));

  if (webDir && existsSync(webDir)) {
    await app.register(staticFiles, {
      root: webDir,
      // The names of the files in assets change with their content
      setHeaders: (reply, path) => void (/[\\/]assets[\\/]/.test(path) && reply.header("cache-control", KEEP)),
    });
    app.get("/kiosk/:id", (_, reply) => reply.sendFile("index.html"));
  }

  await db.listen(CHANNEL, (station) => {
    pushAll(station || undefined).catch((error: unknown) => app.log.error(error));
  });

  app.decorate("tick", async () => {
    await db.tx((q) => closeExpired(q, now()));
    await pushAll();
  });
  app.decorate("drain", () => void (draining = true));
  return app;
}
