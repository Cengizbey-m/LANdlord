import type { Receipt } from "../../shared/price.ts";
import type { Answer } from "../../shared/station.ts";

/** Sends a command to the server. The public demo uses line.ts instead of HTTP. */
export type Post = (path: string, body?: object) => Promise<Omit<Answer, "id">>;

export const overHttp = (token: string): Post => async (path, body) => {
  const response = await fetch(path, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
};

async function command<T>(sent: ReturnType<Post>): Promise<T> {
  const { status, text } = await sent;
  const answer = text ? JSON.parse(text) : undefined;
  if (status >= 400) throw new Error(answer?.message ?? `The server answered ${status}`);
  return answer as T;
}

export const startSession = (post: Post, station: string, player: string, minutes: number) =>
  command<{ session: number }>(post(`/api/stations/${station}/sessions`, { player, minutes }));
export const extendSession = (post: Post, session: number, minutes: number) =>
  command<undefined>(post(`/api/sessions/${session}/extend`, { minutes }));
export const endSession = (post: Post, session: number) => command<Receipt>(post(`/api/sessions/${session}/end`));
