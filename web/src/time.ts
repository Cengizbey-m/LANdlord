import { useEffect, useState } from "react";

/** 3725 -> "1:02:05", 65 -> "1:05" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const [h, m, rest] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, String(s % 60).padStart(2, "0")];
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

const cad = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
export const money = (cents: number) => cad.format(cents / 100);

/** `now` is up to a second old when an answer arrives, so the result is never more than what the server said. */
export const remaining = (heard: number, until: number, now: number) => Math.min(heard, (until - now) / 1000);

/** How far the blind of a window is down: open until the last hour, closed when the time is up. */
export const blind = (secondsLeft: number) => Math.min(1, Math.max(0, 1 - secondsLeft / 3600));

/** Milliseconds since the page opened, read again every second. Unlike the time of day it never jumps. */
export function useNow(): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
