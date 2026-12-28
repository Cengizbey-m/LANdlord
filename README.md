# LANdlord

Every gaming cafe counter hears the same three questions all night: who's on PC 7, how long do they have left, and how much
do they owe? LANdlord answers all three. Staff see every PC and console live, each machine shows its own countdown, and when
the time is up a small agent locks the PC. No arguing with the counter.

![The counter as a motel at night: lit windows with a countdown are taken, dark ones are free, two are shuttered](docs/floor.jpg)

## Try it

The demo is live: **[lan-lord.vercel.app](https://lan-lord.vercel.app)**. It lends you a PC; open its screen on your phone, press
Start at the counter, and the light goes on in your hand.

On your own machine Node 24 is enough. The demo brings its own database, twenty simulated machines and guests who come and go.

```
npm install
npm run demo        # http://localhost:8080
```

With a real PostgreSQL: copy `.env.example` to `.env`, fill it in and run `docker compose up --build`.

## The parts

| Part | Where | What it does |
|---|---|---|
| Server | `server/` (TypeScript, Fastify) | Sessions, prices, live feed, station check-ins, metrics |
| Counter and kiosk | `web/` (React) | The staff screen at `/` and the screen of each machine at `/kiosk/pc-01` |
| Station agent | `agent/agent.py` (Python, standard library only) | Locks and unlocks a PC; small enough to live in a network-boot image |
| Deployment | `Dockerfile`, `compose.yaml`, `k8s/` | One container, or two copies behind a Kubernetes service |
| Public demo | `Dockerfile.demo`, `server/demo.ts`, `web/src/demo.tsx` | Everything in one process; no other build contains any of it |

## Why it works this way

**The database decides who gets the station.** Two people at two counters can press Start at the same moment. A check in the
code would let both through, so a partial unique index allows one open session per station and the second request gets a
clear "pc-02 already has a player". The demo has a button that presses Start twice at once.

**The floor reads from across the room.** A lit window is taken and a dark one is free. During the last hour the blind comes
down, and in the last five minutes the light turns red. The NO on the sign lights up only when every seat is gone.

**No state in the server.** A station's status is worked out from the database and the clock whenever it is read. Any copy
can answer, a restart loses nothing, and there are no timers to get out of step.

**Live without polling.** Every change sends a PostgreSQL `NOTIFY` inside its transaction. Each copy of the server listens and
pushes that one station to the screens connected to it, so it does not matter which copy handled the click. A full picture
follows every five seconds, which repairs anything missed and shows machines that went silent.

**Players survive a network problem.** The agent is told the seconds that are left, not a time of day, because a machine that
boots over the network can have a wrong clock. If the server is unreachable the player keeps playing until the last known end,
and then the machine locks itself.

**Pressing End twice costs once.** The second press returns the same receipt. Prices are whole cents, and a session keeps the
hourly price it started with.

**Deployments nobody notices.** On a stop signal the server first fails its readiness check, waits, and then closes. CI proves
it: on a fresh Kubernetes cluster a client keeps asking for its remaining time while the pipeline ships a new version, ships a
broken one and rolls it back. One failed request fails the build (`scripts/rollout-test.sh`).

## Deploy to Kubernetes

```
kubectl create namespace landlord
kubectl -n landlord create secret generic landlord --from-literal=POSTGRES_PASSWORD=... \
  --from-literal=DATABASE_URL=postgres://postgres:...@postgres:5432/postgres --from-literal=STAFF_TOKEN=...
kubectl apply -k k8s
kubectl -n landlord exec deploy/server -- node server/main.ts --seed     # prints one token per machine, once
```

Put each token in a file on its machine and start the agent:

```
python agent.py --server http://landlord.lan --token-file /etc/landlord/token --on-lock "..." --on-unlock "..."
```

Prometheus metrics are at `/metrics`: stations by status, and response times by route.

## Tests

`npm test` runs 71 tests in a few seconds against PostgreSQL compiled to WebAssembly; CI runs the server ones again on a real
PostgreSQL server. `python -m unittest` in `agent/` covers the agent. `npm run build:demo && npm run test:browser` plays a
visitor's evening in a real browser, on a computer and on a phone, against two copies of the demo that answer in turn, and lets
axe look for accessibility problems. `npm run lint` and `npm run types` do the rest.

## Limits

One staff token for everyone, so there is no record of who did what. No card payments: it says what to charge and trusts the
counter. Consoles cannot run the agent, so their time is shown but not enforced.

A shop runs its copies of the server on one PostgreSQL. The public demo has none, and its host starts as many copies as it likes,
so two visitors may see two different floors. A page therefore stays with the copy it started with: its commands travel over the
live connection, and the screen on the phone looks for that copy. The demo keeps only the first letter of a name, starts afresh
when nobody was there for a while, and closes itself in a tab that nobody has touched for fifteen minutes.

The fonts, [Antonio](https://github.com/googlefonts/antonioFont) and [Tilt Neon](https://github.com/googlefonts/Tilt-Fonts), are
under the SIL Open Font License (`web/src/fonts/`).

Built in December 2026 by Muhammed Cengiz, with Claude Code as a coding assistant.
