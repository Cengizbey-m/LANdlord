import type { FastifyReply, FastifyRequest } from "fastify";
import { Gauge, Histogram, Registry } from "prom-client";
import type { Status } from "../shared/station.ts";
import type { Db } from "./db.ts";
import { stations } from "./floor.ts";

const STATUSES: Status[] = ["free", "playing", "ending", "offline"];

export function createMetrics(db: Db, now: () => Date) {
  const registry = new Registry();
  const requests = new Histogram({
    name: "landlord_http_request_seconds",
    help: "Time to answer a request",
    labelNames: ["method", "route", "status"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
    registers: [registry],
  });
  new Gauge({
    name: "landlord_stations",
    help: "Stations by status",
    labelNames: ["status"],
    registers: [registry],
    async collect() {
      const floor = await stations(db, now());
      for (const status of STATUSES) this.set({ status }, floor.filter((station) => station.status === status).length);
    },
  });
  return {
    contentType: registry.contentType,
    text: () => registry.metrics(),
    observe(request: FastifyRequest, reply: FastifyReply) {
      // The route pattern, not the address: one label per station id would grow without end.
      const route = request.routeOptions.url ?? "unknown";
      requests.observe({ method: request.method, route, status: reply.statusCode }, reply.elapsedTime / 1000);
    },
  };
}
