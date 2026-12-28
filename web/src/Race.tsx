import { useState } from "react";
import type { Station } from "../../shared/station.ts";
import { endSession, type Post, startSession } from "./api.ts";

/** Presses Start at two counters at once, to show that the database lets only one of them win. Only in the public demo. */
export function Race({ post, stations }: { post: Post; stations: Station[] }) {
  const [answers, setAnswers] = useState<string[]>();
  const [running, setRunning] = useState(false);
  // The first free PC belongs to the visitor, see Guide
  const seat = stations.filter(({ kind, status }) => kind === "pc" && status === "free").slice(1).at(-1)?.id;

  const race = async () => {
    if (!seat) return;
    setRunning(true);
    const press = () => startSession(post, seat, "Race", 30).then(
      ({ session }) => ({ session, said: `got ${seat}` }),
      (error: Error) => ({ session: undefined, said: error.message }),
    );
    const both = await Promise.all([press(), press()]);
    setAnswers(both.map(({ said }) => said));
    for (const { session } of both) if (session) await endSession(post, session).catch(() => undefined);
    setRunning(false);
  };

  return (
    <aside className="race">
      <h2>Two counters, one seat</h2>
      <p>Two people press Start for the same PC at the same moment. The database decides who gets it, not the page.</p>
      <button onClick={() => void race()} disabled={running || !seat}>
        Press both
      </button>
      <ul aria-live="polite">
        {answers?.map((said, i) => (
          <li key={i}>
            <b>{i ? "Right" : "Left"} counter:</b> {said}
          </li>
        ))}
      </ul>
    </aside>
  );
}
