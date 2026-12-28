/** Two copies of the demo behind one address that asks them in turn, because that is what its host does. */

import { type ChildProcess, spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { connect } from "node:net";

const PORT = Number(process.env.PORT);
const ports = [PORT + 1, PORT + 2];
let turn = 0;
const next = () => ports[turn++ % ports.length]!;

const copies: ChildProcess[] = ports.map((port) =>
  spawn(process.execPath, ["server/demo.ts"], { env: { ...process.env, PORT: String(port) }, stdio: "inherit" }),
);
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    for (const copy of copies) copy.kill();
    process.exit(0);
  });
}
for (const port of ports) {
  while (!(await fetch(`http://localhost:${port}/healthz`).catch(() => undefined))?.ok) await new Promise((later) => setTimeout(later, 200));
}

const host = createServer((asked, answer) => {
  const { method, url: path, headers } = asked;
  const passedOn = request({ host: "localhost", port: next(), method, path, headers }, (heard) => {
    answer.writeHead(heard.statusCode!, heard.headers);
    heard.pipe(answer);
  });
  passedOn.on("error", () => answer.destroy());
  asked.pipe(passedOn);
});
host.on("upgrade", (asked, page, head) => {
  const copy = connect(next(), "localhost", () => {
    const headers = asked.rawHeaders.map((text, i) => (i % 2 ? `${text}\r\n` : `${text}: `)).join("");
    copy.write(`GET ${asked.url} HTTP/1.1\r\n${headers}\r\n`);
    copy.write(head);
    copy.pipe(page).pipe(copy);
  });
  copy.on("error", () => page.destroy());
  page.on("error", () => copy.destroy());
});
host.listen(PORT);
