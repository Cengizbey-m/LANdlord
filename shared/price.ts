/** What a session costs, in whole cents. Started minutes count, and the shortest charge is fifteen minutes. */

export const MINIMUM_MINUTES = 15;
const HST_PERCENT = 13;

export type Receipt = { minutes: number; subtotalCents: number; hstCents: number; totalCents: number };

export function price(centsPerHour: number, startedAt: Date, endedAt: Date): Receipt {
  const played = Math.ceil((endedAt.getTime() - startedAt.getTime()) / 60_000);
  const minutes = Math.max(MINIMUM_MINUTES, played);
  const subtotalCents = Math.round((centsPerHour * minutes) / 60);
  const hstCents = Math.round((subtotalCents * HST_PERCENT) / 100);
  return { minutes, subtotalCents, hstCents, totalCents: subtotalCents + hstCents };
}
