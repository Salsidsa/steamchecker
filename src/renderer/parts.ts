// How an earlier meeting is worded. Pure functions.

import type { Encounters } from "../shared/types";
import { agoDays } from "../shared/ago";
import { plural } from "./site-facts";

/** "3 дня назад" for a match date. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "дата неизвестна";
  return agoDays(Math.floor((now - new Date(iso).getTime()) / 86_400_000));
}

/** "встречал 2 раза, последний 5 дней назад" for a player met in earlier matches. */
export function metText(m: Encounters, now = Date.now()): string {
  const when = ago(new Date(m.last).toISOString(), now);
  return `встречал ${m.times} ${plural(m.times, ["раз", "раза", "раз"])}, ${m.times > 1 ? "последний " : ""}${when}`;
}
