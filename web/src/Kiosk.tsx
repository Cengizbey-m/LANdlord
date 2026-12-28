import { useEffect, useState } from "react";
import { ENDING_SOON_SECONDS, type KioskState } from "../../shared/station.ts";
import { Sign } from "./Counter.tsx";
import { blind, clock, money, remaining, useNow } from "./time.ts";

const ASK_EVERY_MS = 3000;
const AT_ONCE = 8;

/** The full-screen page on each machine. If the server is away it keeps counting down from what it last heard. */
export function Kiosk({ station }: { station: string }) {
  const [state, setState] = useState<KioskState & { until: number }>();
  const now = useNow();

  useEffect(() => {
    const ask = async () => {
      const once = () => fetch(`/api/kiosk/${station}${location.search}`);
      let response = await once();
      // The public demo runs in several copies, and this one does not know the screen. Many requests at once reach all of them.
      if (response.status === 204) {
        const all = await Promise.all(Array.from({ length: AT_ONCE }, once));
        response = all.find(({ status }) => status === 200) ?? response;
      }
      if (response.status !== 200) return;
      const heard = (await response.json()) as KioskState;
      setState({ ...heard, until: performance.now() + heard.secondsLeft * 1000 });
    };
    const quietly = () => void ask().catch(() => undefined);
    quietly();
    const timer = setInterval(quietly, ASK_EVERY_MS);
    return () => clearInterval(timer);
  }, [station]);

  const left = state ? remaining(state.secondsLeft, state.until, now) : 0;
  const on = left > 0;
  const soon = on && left <= ENDING_SOON_SECONDS;
  // One element for all states, so the light can go on and off instead of jumping
  return (
    <main className="kiosk" data-on={on} data-soon={soon}>
      <span className="blind" style={{ height: on ? `${100 * blind(left)}%` : 0 }} />
      <p className="room">{station}</p>
      {on ? (
        <>
          <h1 role="timer">{clock(left)}</h1>
          <p>{soon ? "Almost done. Need more time? Ask at the counter." : "Have fun"}</p>
        </>
      ) : (
        <>
          <Sign />
          {state && (
            <>
              <p>Ask at the counter to start</p>
              <p className="price">{money(state.centsPerHour)} per hour, plus HST</p>
            </>
          )}
        </>
      )}
    </main>
  );
}
