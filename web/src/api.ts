import type { Receipt } from "../../shared/price.ts";

async function post<T>(token: string, path: string, body?: object): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  const answer = text ? JSON.parse(text) : undefined;
  if (!response.ok) throw new Error(answer?.message ?? `The server answered ${response.status}`);
  return answer as T;
}

export const startSession = (token: string, station: string, player: string, minutes: number) =>
  post<{ session: number }>(token, `/api/stations/${station}/sessions`, { player, minutes });
export const extendSession = (token: string, session: number, minutes: number) =>
  post<undefined>(token, `/api/sessions/${session}/extend`, { minutes });
export const endSession = (token: string, session: number) => post<Receipt>(token, `/api/sessions/${session}/end`);
