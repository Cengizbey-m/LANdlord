import type { Answer, Order } from "../../shared/station.ts";
import type { Post } from "./api.ts";

const LOST = { status: 503, text: JSON.stringify({ message: "The connection was lost. Try again in a moment." }) };

/** Commands over the live connection of the public demo. `copy` in server/app.ts says why. */
export function line(socket: WebSocket) {
  const waiting = new Map<number, (answer: Omit<Answer, "id">) => void>();
  let last = 0;
  let lost = false;

  const post: Post = (path, body) =>
    new Promise((resolve) => {
      if (lost) return resolve(LOST);
      waiting.set(++last, resolve);
      socket.send(JSON.stringify({ id: last, path, body } satisfies Order));
    });
  const hear = (answer: Answer) => {
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  };
  const lose = () => {
    lost = true;
    for (const resolve of waiting.values()) resolve(LOST);
  };
  return { post, hear, lose };
}
