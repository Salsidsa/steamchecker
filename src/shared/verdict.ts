// Who is worth a look, in points from 0 to 100: the rule the person gave on 2026-12-18, in points since 2026-12-22. csst.at's
// numbers first, which count for nothing when FACEIT explains them; then CSRep, whose low trust is enough by itself. Bans, Leetify's match history and the
// reputation score have no say in it.
//
// The main process takes the class (and the siren) from here, the pages the reasons, so they can't disagree.

import { agoDays } from "./ago";
import type { CsrepSummary, CsstSummary, CsstTone, EvidenceClass, PlayerDetail } from "./types";

/** An aim rating from here, with a time to damage csst.at shows in orange, is strong. Compared as shown: 92.5 reads 93. */
const AIM_STRONG = 93;
/** A FACEIT match at most this long ago explains strong numbers: four months, the last day shown as "4 мес". */
export const FACEIT_ACTIVE_DAYS = 134;
/** CSRep's trust or statistical trust under this is doubt; a trust under it makes the player HIGH whatever the rest says. */
export const TRUST_LOW = 80;
/** What each thing adds. Aim and time to damage add up; an extreme number is worth its own points, whatever the aim. */
export const POINTS = { aim: 20, ttd: 25, extreme: 70, trust: 45, stats: 25 } as const;
/** The class begins at so many points. */
export const CLASS_FROM = { VERY_HIGH: 70, HIGH: 45, ELEVATED: 20 } as const;
/**
 * Where csst.at's colours change, read off 24 of its pages on 2026-12-18. It moves them with its list of pros, so its own colour
 * goes first; these stand in for a number without one: Leetify's, or csst.at's when the site fails to colour it.
 */
const TTD_ORANGE_MS = 447, TTD_RED_MS = 365, PREAIM_RED_DEG = 6.5;
const DAY_MS = 86_400_000;

export interface VerdictStep {
  /** "bad" speaks against the player, "ok" for them, "plain" says nothing either way. */
  tone: "bad" | "ok" | "plain";
  text: string;
  /** What it added to the score, when it did. */
  points?: number;
}

export interface Verdict {
  classification: EvidenceClass;
  /** 0 to 100. Not a chance of cheating: it only puts players in order. */
  score: number;
  /** What it went by, in the order it looked. */
  steps: VerdictStep[];
  /** The numbers worth a look: those that counted against the player, and a FACEIT match long ago. */
  marks: { aim: boolean; preaim: boolean; ttd: boolean; trust: boolean; faceit: boolean };
  /** FACEIT is why numbers like these are fine. */
  explained: boolean;
  /** CSRep doubts the player: their trust, or only their statistics. */
  doubt: "trust" | "stats" | null;
}

/** What the rule reads of a player. */
export interface Judged {
  csst?: CsstSummary | null;
  csrep?: CsrepSummary | null;
  detail?: PlayerDetail | null;
}

/** Aim, preaim and time to damage: csst.at's, else Leetify's, whose numbers csst.at shows. */
export function aimNumbers({ csst, detail }: Judged): { aim: number | null; preaim: number | null; ttd: number | null } {
  const m = detail?.metrics;
  return { aim: csst?.aim ?? m?.aim ?? null, preaim: csst?.preaim ?? m?.preaim ?? null, ttd: csst?.reactionMs ?? m?.reactionMs ?? null };
}

/** Whole days since the last FACEIT match; null when there was none, undefined while csst.at hasn't said. */
export function faceitDays(csst: CsstSummary | null | undefined, now = Date.now()): number | null | undefined {
  if (!csst || csst.faceitPending) return undefined;
  const at = csst.faceitLastMatch ? Date.parse(csst.faceitLastMatch) : NaN;
  return Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / DAY_MS)) : null;
}

const comma = (v: number, digits: number) => v.toFixed(digits).replace(".", ",");

export function verdictOf(p: Judged, now = Date.now()): Verdict {
  const { aim, preaim, ttd } = aimNumbers(p);
  const ttdTone: CsstTone | undefined = (p.csst?.reactionMs != null ? p.csst.tones?.reaction : undefined) ?? lines(ttd, TTD_ORANGE_MS, TTD_RED_MS);
  const preaimTone: CsstTone | undefined = (p.csst?.preaim != null ? p.csst.tones?.preaim : undefined) ?? lines(preaim, 0, PREAIM_RED_DEG);
  const extreme = ttdTone === "red" || preaimTone === "red";
  const highAim = aim !== null && Math.round(aim) >= AIM_STRONG;
  const strong = extreme || (highAim && ttdTone !== undefined);

  const days = faceitDays(p.csst, now);
  const plays = days != null && days <= FACEIT_ACTIVE_DAYS;
  const offFaceit = days !== undefined && !plays;
  /** Played once, not for a long time: marked whatever the numbers, though it changes the class only of strong ones. */
  const lapsed = days != null && !plays;
  /** Something FACEIT has to explain: strong numbers, or a high aim alone, with an ordinary time to damage. */
  const raised = strong || highAim;

  const trust = p.csrep?.trustScore ?? null, stat = p.csrep?.statisticalTrust ?? null;
  const distrusted = trust !== null && trust < TRUST_LOW;
  const doubt = distrusted || (stat !== null && stat < TRUST_LOW);

  // While csst.at hasn't said about FACEIT, strong numbers are worth no more than a high aim: FACEIT may yet explain them.
  const full = extreme ? POINTS.extreme : (highAim ? POINTS.aim : 0) + (strong ? POINTS.ttd : 0);
  const forNumbers = plays ? 0 : days === undefined ? Math.min(full, POINTS.aim) : full;
  const forCsrep = distrusted ? POINTS.trust : doubt ? POINTS.stats : 0;
  const score = Math.min(100, forNumbers + forCsrep);
  const worth = (points: number) => (points ? { points } : {});

  const steps: VerdictStep[] = [];
  const nothing = aim === null && preaim === null && ttd === null;
  if (nothing) steps.push({ tone: "plain", text: "На csst.at нет статистики" });
  else if (!raised) steps.push({ tone: "ok", text: "Цифры обычные" });
  else {
    const shown = [aim !== null && `Aim ${comma(aim, 0)}`, ttd !== null && `TTD ${comma(ttd, 0)} мс`, preaimTone === "red" && preaim !== null && `preaim ${comma(preaim, 1)}°`];
    steps.push({ tone: "bad", text: `${shown.filter(Boolean).join(", ")}: ${extreme ? "запредельные цифры" : strong ? "сильные цифры" : "высокий aim при обычном TTD"}`, ...worth(forNumbers) });
    steps.push(days === undefined ? { tone: "plain", text: "Про FACEIT csst.at ещё не ответил" }
      : days === null ? { tone: "bad", text: "На FACEIT не играет" }
      : plays ? { tone: "ok", text: `Играл на FACEIT: последний матч ${agoDays(days)}` }
      : { tone: "bad", text: `Давно не играл на FACEIT: последний матч ${agoDays(days)}` });
  }
  if (!raised && lapsed) steps.push({ tone: "bad", text: `Давно не играл на FACEIT: последний матч ${agoDays(days)}` });
  if (trust === null && !doubt) steps.push({ tone: "plain", text: p.csrep ? "CSRep ещё не поставил оценку" : "CSRep ещё не ответил" });
  else if (doubt) steps.push({ tone: "bad", text: distrusted ? `CSRep не доверяет: ${Math.round(trust)} из 100` : `CSRep не доверяет статистике: ${Math.round(stat!)} из 100`, points: forCsrep });
  else steps.push({ tone: "ok", text: `CSRep не против: ${Math.round(trust!)} из 100` });

  const classification: EvidenceClass = score >= CLASS_FROM.VERY_HIGH ? "VERY_HIGH"
    : score >= CLASS_FROM.HIGH ? "HIGH"
    : score >= CLASS_FROM.ELEVATED ? "ELEVATED"
    : nothing ? "INSUFFICIENT_DATA" : "NORMAL";
  return {
    classification, score, steps,
    marks: {
      aim: highAim, preaim: preaimTone === "red", ttd: ttdTone !== undefined,
      trust: distrusted, faceit: lapsed || (raised && offFaceit),
    },
    explained: raised && plays,
    doubt: distrusted ? "trust" : doubt ? "stats" : null,
  };
}

/** The colour a number should have on csst.at; lower is better. */
function lines(v: number | null, orange: number, red: number): CsstTone | undefined {
  return v === null ? undefined : v <= red ? "red" : v <= orange ? "orange" : undefined;
}
