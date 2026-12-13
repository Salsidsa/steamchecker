// A FACEIT account whose last match is long ago: worth a flag (a bought or revived account plays like this). Shared by
// the main process (enrich.ts raises the class) and the windows (the red mark on the card).

import { plural } from "./plural";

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
  const years = Math.floor(days / FACEIT_IDLE_DAYS);
  return { days, text: `${years} ${plural(years, ["год", "года", "лет"])} назад` };
}
