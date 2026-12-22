import { type FormEvent, useState } from "react";
import { price, type Receipt } from "../../shared/price.ts";
import type { Status } from "../../shared/station.ts";
import { endSession, extendSession, startSession } from "./api.ts";
import { Dialog } from "./Dialog.tsx";
import { clock, money, remaining, useNow } from "./time.ts";
import { type LiveStation, useFloor } from "./useFloor.ts";

const KEY = "staff-token";
const LENGTHS = [30, 60, 120, 180];
const LABEL: Record<Status, string> = { free: "Free", playing: "Playing", ending: "Almost done", offline: "Offline" };

export function Counter() {
  const [token, setToken] = useState(() => sessionStorage.getItem(KEY) ?? "");
  const [refused, setRefused] = useState(false);
  if (token) {
    const signOut = () => {
      sessionStorage.removeItem(KEY);
      setRefused(true);
      setToken("");
    };
    return <Floor token={token} onSignedOut={signOut} />;
  }
  const signIn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = String(new FormData(event.currentTarget).get("token")).trim();
    sessionStorage.setItem(KEY, typed);
    setToken(typed);
  };
  return (
    <form className="sign-in" onSubmit={signIn}>
      <h1>LANdlord</h1>
      <label>
        Staff token
        <input name="token" type="password" autoComplete="current-password" required autoFocus />
      </label>
      {refused && <p role="alert">That token was not accepted.</p>}
      <button className="primary">Open the floor</button>
    </form>
  );
}

function Floor({ token, onSignedOut }: { token: string; onSignedOut: () => void }) {
  const { stations, live } = useFloor(token, onSignedOut);
  const now = useNow();
  const [starting, setStarting] = useState<LiveStation>();
  const [receipt, setReceipt] = useState<{ station: string; player: string; receipt: Receipt }>();
  const [problem, setProblem] = useState("");

  const run = (work: Promise<unknown>) =>
    work.then(
      () => setProblem(""),
      (error: Error) => setProblem(error.message),
    );
  const count = (status: Status) => stations.filter((station) => station.status === status).length;

  return (
    <>
      <header>
        <h1>LANdlord</h1>
        <ul className="counts">
          {(Object.keys(LABEL) as Status[]).map((status) => (
            <li key={status} data-status={status}>
              <b>{count(status)}</b> {LABEL[status]}
            </li>
          ))}
        </ul>
        <span className="link" data-live={live} role="status">
          {live ? "Live" : "Connecting…"}
        </span>
      </header>
      {problem && <p role="alert">{problem}</p>}
      <main>
        {(["pc", "console"] as const).map((kind) => (
          <section key={kind} aria-label={kind === "pc" ? "PCs" : "Consoles"}>
            <h2>{kind === "pc" ? "PCs" : "Consoles"}</h2>
            <div className="grid">
              {stations
                .filter((station) => station.kind === kind)
                .map((station) => (
                  <Tile
                    key={station.id}
                    station={station}
                    secondsLeft={remaining(station.session?.secondsLeft ?? 0, station.until, now)}
                    onStart={() => setStarting(station)}
                    onExtend={(session) => run(extendSession(token, session, 30))}
                    onEnd={(session, player) =>
                      run(endSession(token, session).then((done) => setReceipt({ station: station.id, player, receipt: done })))
                    }
                  />
                ))}
            </div>
          </section>
        ))}
      </main>
      {starting && <StartDialog token={token} station={starting} onClose={() => setStarting(undefined)} />}
      {receipt && (
        <Dialog title={`Receipt for ${receipt.player}`} onClose={() => setReceipt(undefined)}>
          <dl>
            <dt>
              {receipt.station}, {receipt.receipt.minutes} minutes
            </dt>
            <dd>{money(receipt.receipt.subtotalCents)}</dd>
            <dt>HST</dt>
            <dd>{money(receipt.receipt.hstCents)}</dd>
            <dt className="total">To pay</dt>
            <dd className="total">{money(receipt.receipt.totalCents)}</dd>
          </dl>
          <form method="dialog">
            <button className="primary">Paid</button>
          </form>
        </Dialog>
      )}
    </>
  );
}

type TileProps = {
  station: LiveStation;
  secondsLeft: number;
  onStart: () => void;
  onExtend: (session: number) => void;
  onEnd: (session: number, player: string) => void;
};

function Tile({ station, secondsLeft, onStart, onExtend, onEnd }: TileProps) {
  const { id, session, status } = station;
  return (
    <article data-status={status} aria-label={id}>
      <h3>
        {id} <small>{LABEL[status]}</small>
      </h3>
      {session ? (
        <>
          <p className="time">{clock(secondsLeft)}</p>
          <p className="player">{session.player}</p>
          <div className="actions">
            <button onClick={() => onExtend(session.id)}>+30 min</button>
            <button onClick={() => onEnd(session.id, session.player)}>End</button>
          </div>
        </>
      ) : (
        <>
          <p className="time empty">{money(station.centsPerHour)}</p>
          <p className="player">per hour</p>
          <div className="actions">
            <button onClick={onStart} disabled={status === "offline"}>
              Start
            </button>
          </div>
        </>
      )}
    </article>
  );
}

function StartDialog({ token, station, onClose }: { token: string; station: LiveStation; onClose: () => void }) {
  const [minutes, setMinutes] = useState(60);
  const [problem, setProblem] = useState("");
  const total = price(station.centsPerHour, new Date(0), new Date(minutes * 60_000)).totalCents;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const player = String(new FormData(event.currentTarget).get("player"));
    startSession(token, station.id, player, minutes).then(onClose, (error: Error) => setProblem(error.message));
  };
  return (
    <Dialog title={`Start ${station.id}`} onClose={onClose}>
      <form onSubmit={submit}>
        <label>
          Player
          <input name="player" maxLength={40} pattern=".*\S.*" required autoFocus autoComplete="off" />
        </label>
        <fieldset>
          <legend>Time</legend>
          {LENGTHS.map((length) => (
            <label key={length} className="choice">
              <input type="radio" name="minutes" checked={minutes === length} onChange={() => setMinutes(length)} />
              {length < 60 ? `${length} min` : `${length / 60} h`}
            </label>
          ))}
        </fieldset>
        {problem && <p role="alert">{problem}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary">Start, {money(total)} at most</button>
        </div>
      </form>
    </Dialog>
  );
}
