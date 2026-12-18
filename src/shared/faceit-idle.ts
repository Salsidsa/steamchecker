// A FACEIT account whose last match is long ago: worth a mark on the card (a bought or revived account plays like
// this). The class doesn't go by it: see verdict.ts.

import { agoDays } from "./ago";

/** From this many days since the last FACEIT match, the account is flagged. */
export const FACEIT_IDLE_DAYS = 365;
const DAY_MS = 86_400_000;

/** How long since the last FACEIT match, when it is a year or more; null otherwise (or without a date). */
export function faceitIdle(lastMatchIso: string | null | undefined, now = Date.now()): { days: number; text: string } | null {
  if (!lastMatchIso) return null;
  const at = Date.parse(lastMatchIso);
  if (!Number.isFinite(at)) return null;
  const days = Math.floor((now - at) / DAY_MS);
  if (days < FACEIT_IDLE_DAYS) return null;
  return { days, text: agoDays(days) };
}
