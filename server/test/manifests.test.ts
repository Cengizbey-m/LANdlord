import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";
import { buildApp } from "../app.ts";
import { testFloor } from "./setup.ts";

/** A typo in a manifest is otherwise found only after a deployment. */
type Manifest = { kind: string; metadata: { name: string }; spec: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (file: string) =>
  parseAllDocuments(readFileSync(new URL(`../../k8s/${file}`, import.meta.url), "utf8")).map((doc) => doc.toJS() as Manifest);

const manifests = [...read("server.yaml"), ...read("postgres.yaml")];
const workloads = manifests.filter(({ kind }) => kind === "Deployment" || kind === "StatefulSet");
const podsOf = (name: string) => workloads.find(({ metadata }) => metadata.name === name)!.spec.template;

let floor: Awaited<ReturnType<typeof testFloor>>;
beforeAll(async () => void (floor = await testFloor()));
afterAll(() => floor.db.close());

describe("the Kubernetes manifests", () => {
  it.each(manifests.filter(({ spec }) => spec.selector))("$kind $metadata.name selects its own pods", ({ metadata, spec }) => {
    expect(podsOf(metadata.name).metadata.labels).toMatchObject(spec.selector.matchLabels ?? spec.selector);
  });

  it.each(manifests.filter(({ kind }) => kind === "Service"))("service $metadata.name points at a port that exists", ({ metadata, spec }) => {
    const ports = podsOf(metadata.name).spec.containers[0].ports.map((port: { name: string }) => port.name);
    expect(ports).toContain(spec.ports[0].targetPort);
  });

  it("checks health at addresses the server answers", async () => {
    const app = await buildApp({ db: floor.db, staffToken: "a-long-staff-token" });
    const [container] = podsOf("server").spec.containers;
    for (const probe of ["startupProbe", "readinessProbe", "livenessProbe"]) {
      expect((await app.inject(container[probe].httpGet.path)).statusCode).toBe(200);
    }
    await app.close();
  });

  it("gives a pod more time to stop than it needs to drain", () => {
    const { spec } = podsOf("server");
    const drain = spec.containers[0].env.find((variable: { name: string }) => variable.name === "DRAIN_SECONDS").value;
    expect(spec.terminationGracePeriodSeconds).toBeGreaterThan(Number(drain) + 10);
  });
});
