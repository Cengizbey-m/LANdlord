/** What the server sends and the screens show. */

export type Status = "free" | "playing" | "ending" | "offline";

export type Station = {
  id: string;
  kind: "pc" | "console";
  centsPerHour: number;
  status: Status;
  session: { id: number; player: string; secondsLeft: number } | null;
};

export type FloorMessage = { full: boolean; stations: Station[] };
export type KioskState = { id: string; centsPerHour: number; secondsLeft: number };

export const ENDING_SOON_SECONDS = 5 * 60;
/** The WebSocket close code for a wrong or missing staff token. */
export const SIGNED_OUT = 4401;
