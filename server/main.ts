import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";
import { connect, migrate } from "./db.ts";
import { seed } from "./seed.ts";

const { DATABASE_URL, STAFF_TOKEN = "", PORT = "8080", DRAIN_SECONDS = "5" } = process.env;
if (!DATABASE_URL) throw new Error("DATABASE_URL is missing");
if (STAFF_TOKEN.length < 16) throw new Error("STAFF_TOKEN has to be at least 16 characters long");

const db = connect(DATABASE_URL);
await migrate(db);

if (process.argv.includes("--seed")) {
  console.log(JSON.stringify(await seed(db), null, 2));
  await db.close();
} else {
  const webDir = fileURLToPath(new URL("../dist", import.meta.url));
  const app = await buildApp({ db, staffToken: STAFF_TOKEN, webDir, logger: true });
  await app.listen({ host: "0.0.0.0", port: Number(PORT) });
  const timer = setInterval(() => app.tick().catch((error: unknown) => app.log.error(error)), 5000);

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, async () => {
      // Fail the readiness check first and wait, so the load balancer stops sending requests before the port closes.
      app.drain();
      await sleep(Number(DRAIN_SECONDS) * 1000);
      clearInterval(timer);
      await app.close();
      await db.close();
    });
  }
}
