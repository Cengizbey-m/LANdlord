/** The whole floor in one process, with nothing to install: an in-memory database and simulated machines. */

import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";
import { embedded, migrate } from "./db.ts";
import { extend, start } from "./floor.ts";
import { seed } from "./seed.ts";

const STAFF_TOKEN = "demo-staff-token";
const PORT = Number(process.env.PORT ?? 8080);

const db = await embedded();
await migrate(db);
const machines = await seed(db);
const app = await buildApp({ db, staffToken: STAFF_TOKEN, webDir: fileURLToPath(new URL("../dist", import.meta.url)) });
await app.listen({ port: PORT });

const url = `http://localhost:${PORT}`;
const beat = () =>
  Promise.all(
    machines.slice(0, -2).map(({ token }) => fetch(`${url}/api/heartbeat`, { method: "POST", headers: { authorization: `Bearer ${token}` } })),
  );
await beat();
setInterval(() => void beat(), 3000);
setInterval(() => void app.tick(), 5000);

const players = ["Amira", "Leo", "Priya", "Sam", "Jun", "Noah", "Zoe", "Mateo"];
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
for (const [i, player] of players.entries()) {
  const station = i < 6 ? machines[i * 3]!.station : `console-${i - 5}`;
  const session = await start(db, ago(57 - i * 7), station, player, 60);
  if (i === 2) await extend(db, new Date(), session, 60);
}

console.log(`Floor:  ${url}   (staff token: ${STAFF_TOKEN})\nKiosk:  ${url}/kiosk/pc-01`);
