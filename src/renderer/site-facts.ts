// What CSRep.GG and csst.at say about a player, as short chips for the overlay line and the cards: the words, a tone
// (colour) and a tooltip. Pure functions, tested in test/site-facts.test.ts.

import type { CsrepSummary, CsstSummary } from "../shared/types";

export type Tone = "good" | "neutral" | "warn" | "bad";

export interface Chip {
  text: string;
  tone: Tone;
  title: string;
}

/** CSRep's trust score from this level is shown green; from TRUST_WARN orange; below it red. */
const TRUST_GOOD = 80;
const TRUST_WARN = 50;
/** Fewer CS2 hours than this is worth a second look. */
const LOW_HOURS = 200;
/** A Steam account younger than this many months is shown as fresh. */
const FRESH_MONTHS = 12;
const MONTH_MS = 30.44 * 86_400_000;

/** The Russian form of a noun for a count: plural(1, ["бан", "бана", "банов"]) is "бан", 2 "бана", 5 "банов". */
export function plural(n: number, forms: readonly [string, string, string]): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

/** 12345 as "12 345", with a narrow no-break space between the thousands. */
export function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function trustTone(score: number): Tone {
  if (score >= TRUST_GOOD) return "good";
  if (score >= TRUST_WARN) return "warn";
  return "bad";
}

export function hoursText(hours: number): string {
  return `${grouped(hours)} ч`;
}

/** How old a Steam account is ("11 лет", "3 мес."), and whether it is fresh; null without a date. */
export function accountAge(iso: string | null | undefined, now = Date.now()): { text: string; fresh: boolean } | null {
  if (!iso) return null;
  const created = Date.parse(iso);
  if (!Number.isFinite(created)) return null;
  const months = Math.floor((now - created) / MONTH_MS);
  const fresh = months < FRESH_MONTHS;
  if (months < 1) return { text: "< 1 мес.", fresh };
  if (months < 12) return { text: `${months} мес.`, fresh };
  const years = Math.floor(months / 12);
  return { text: `${years} ${plural(years, ["год", "года", "лет"])}`, fresh };
}

/** CSRep's chips: bans and flags first (they matter most), then the trust score and CS2 hours. */
export function csrepChips(c: CsrepSummary): Chip[] {
  const chips: Chip[] = [];
  if (c.bansCount > 0)
    chips.push({ text: `${c.bansCount} ${plural(c.bansCount, ["бан", "бана", "банов"])}`, tone: "bad", title: "Баны на аккаунте по данным CSRep.GG" });
  if (c.flagsCount > 0)
    chips.push({ text: `${c.flagsCount} ${plural(c.flagsCount, ["флаг", "флага", "флагов"])}`, tone: "warn", title: "Автоматические флаги CSRep.GG" });
  if (c.trustScore !== null)
    chips.push({ text: `CSRep ${Math.round(c.trustScore)}%`, tone: trustTone(c.trustScore), title: "Trust Score на CSRep.GG (100% — ничего подозрительного)" });
  if (c.cs2Hours !== null)
    chips.push({ text: hoursText(c.cs2Hours), tone: c.cs2Hours < LOW_HOURS ? "warn" : "neutral", title: "Часы в CS2 по данным CSRep.GG" });
  return chips;
}

/** csst.at's chips: the Steam account's age and its Steam XP level (Premier and FACEIT go with the ranks). */
export function csstChips(c: CsstSummary, now = Date.now()): Chip[] {
  const chips: Chip[] = [];
  const age = accountAge(c.steamCreatedAt, now);
  if (age)
    chips.push({ text: `Steam ${age.text}`, tone: age.fresh ? "warn" : "neutral", title: `Аккаунт Steam создан ${new Date(c.steamCreatedAt!).toLocaleDateString("ru-RU")} (csst.at)` });
  if (c.xpLevel !== null)
    chips.push({ text: `XP ${c.xpLevel}`, tone: "neutral", title: "Уровень XP в CS2 (csst.at)" });
  return chips;
}
