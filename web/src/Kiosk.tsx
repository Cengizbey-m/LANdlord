import { useEffect, useState } from "react";
import { ENDING_SOON_SECONDS, type KioskState } from "../../shared/station.ts";
import { clock, money, remaining, useNow } from "./time.ts";

const ASK_EVERY_MS = 3000;

/** The full-screen page on each machine. If the server is away it keeps counting down from what it last heard. */
export function Kiosk({ station }: { station: string }) {
  const [state, setState] = useState<KioskState & { until: number }>();
  const now = useNow();

  useEffect(() => {
    const ask = async () => {
      const response = await fetch(`/api/kiosk/${station}`);
      if (!response.ok) return;
      const heard = (await response.json()) as KioskState;
      setState({ ...heard, until: performance.now() + heard.secondsLeft * 1000 });
    };
    const quietly = () => void ask().catch(() => undefined);
    quietly();
    const timer = setInterval(quietly, ASK_EVERY_MS);
    return () => clearInterval(timer);
  }, [station]);

  if (!state) return <div className="kiosk">{station}</div>;
  const left = remaining(state.secondsLeft, state.until, now);
  if (left <= 0) {
    return (
      <div className="kiosk">
        <p>{station}</p>
        <h1>Ask at the counter to start</h1>
        <p>{money(state.centsPerHour)} per hour, plus HST</p>
      </div>
    );
  }
  const soon = left <= ENDING_SOON_SECONDS;
  return (
    <div className="kiosk" data-soon={soon}>
      <p>{station}</p>
      <h1 role="timer">{clock(left)}</h1>
      <p>{soon ? "Almost done. Need more time? Ask at the counter." : "Have fun"}</p>
    </div>
  );
}
