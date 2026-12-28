import { useCallback, useEffect, useRef, useState } from "react";
import { type Answer, type FloorMessage, SIGNED_OUT, type Station } from "../../shared/station.ts";
import { overHttp, type Post } from "./api.ts";
import { line } from "./line.ts";

/** `until` is on the performance.now() clock, so the countdown does not depend on the time of day of this computer. */
export type LiveStation = Station & { until: number };

const FIRST_RETRY_MS = 1000;
const LONGEST_RETRY_MS = 10_000;

/** The floor as the server sees it, kept up to date over a WebSocket that reconnects by itself. */
export function useFloor(token: string, onSignedOut: () => void) {
  const [floor, setFloor] = useState<ReadonlyMap<string, LiveStation>>(new Map());
  const [live, setLive] = useState(false);
  const [copy, setCopy] = useState<string>();
  const direct = useRef<Post>(undefined);
  const post = useCallback<Post>((path, body) => (direct.current ?? overHttp(token))(path, body), [token]);
  const signedOut = useRef(onSignedOut);
  useEffect(() => void (signedOut.current = onSignedOut), [onSignedOut]);

  useEffect(() => {
    let socket: WebSocket;
    let timer: ReturnType<typeof setTimeout>;
    let retry = FIRST_RETRY_MS;
    let stopped = false;

    const connect = () => {
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/live`);
      const { post: overLine, hear, lose } = line(socket);
      socket.onopen = () => socket.send(token);
      socket.onmessage = (event: MessageEvent<string>) => {
        const message = JSON.parse(event.data) as FloorMessage | Answer;
        if ("status" in message) return hear(message);
        if (message.copy) {
          direct.current = overLine;
          setCopy(message.copy);
        }
        const now = performance.now();
        const fresh = message.stations.map((s) => [s.id, { ...s, until: now + (s.session?.secondsLeft ?? 0) * 1000 }] as const);
        setFloor((before) => new Map(message.full ? fresh : [...before, ...fresh]));
        setLive(true);
        retry = FIRST_RETRY_MS;
      };
      socket.onclose = (event) => {
        lose();
        setLive(false);
        if (stopped) return;
        if (event.code === SIGNED_OUT) return signedOut.current();
        timer = setTimeout(connect, retry);
        retry = Math.min(retry * 2, LONGEST_RETRY_MS);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket.close();
    };
  }, [token]);

  return { stations: [...floor.values()], live, copy, post };
}
