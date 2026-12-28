/** The whole floor in one process, with nothing to install: an in-memory database, simulated machines and made-up players. */

import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DEMO_TOKEN } from "../shared/demo.ts";
import { buildApp } from "./app.ts";
import { embedded, migrate } from "./db.ts";
import { FloorError, heartbeat } from "./floor.ts";
import { fill, guests, initial } from "./guests.ts";
import { seed } from "./seed.ts";

const { PORT = "8080", HOST = "localhost" } = process.env;
const BEAT_MS = 4000;

const db = await embedded();
await migrate(db);
const machines = await seed(db);
const webDir = fileURLToPath(new URL("../dist", import.meta.url));
const app = await buildApp({ db, staffToken: DEMO_TOKEN, webDir, playerName: initial, copy: randomUUID().slice(0, 8) });

let lastBeat = 0;
async function beat() {
  lastBeat = Date.now();
  // The last two machines stay silent, so the floor also shows what "offline" looks like
  await Promise.all(machines.slice(0, -2).map(({ token }) => heartbeat(db, new Date(), token)));
  await app.tick();
}
async function wakeUp() {
  await beat();
  await fill(db, new Date());
}

// A host may freeze the process while nobody is there. The first visitor after that must not find a dead floor.
app.addHook("onRequest", async () => {
  if (Date.now() - lastBeat > 3 * BEAT_MS) await wakeUp();
});
await wakeUp();
const every = (ms: number, work: () => Promise<void>) =>
  setInterval(() => void work().catch((error: unknown) => error instanceof FloorError || console.error(error)), ms);
every(BEAT_MS, beat);
every(9000, () => guests(db, new Date()));
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => process.exit(0));

await app.listen({ host: HOST, port: Number(PORT) });
console.log(`Floor:  http://localhost:${PORT}\nKiosk:  http://localhost:${PORT}/kiosk/pc-01`);
