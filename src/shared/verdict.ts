// Who is worth a look, in points from 0 to 100: the rule the person gave on 2026-12-18, in points since 2026-12-22. csst.at's
// numbers first, which count for little or nothing when FACEIT explains them; then CSRep, whose low trust is enough by itself. Bans, Leetify's match history and the
// reputation score have no say in it.
//
// The main process takes the class (and the siren) from here, the pages the reasons, so they can't disagree.

import { agoDays } from "./ago";
import type { CsrepSummary, CsstSummary, CsstTone, EvidenceClass, PlayerDetail } from "./types";

/** An aim rating from here is marked. Compared as shown: 92.5 reads 93. */
const AIM_STRONG = 93;
/** A FACEIT match at most this long ago explains strong numbers: four months, the last day shown as "4 мес". */
export const FACEIT_ACTIVE_DAYS = 134;
/** Numbers that would make a player HIGH are explained in full only by a match less than this long ago; an older one leaves them ELEVATED. */
const FACEIT_FRESH_DAYS = 14;
/** CSRep's trust or statistical trust under this is doubt; a trust under it makes the player HIGH unless csrepDoubt knows a lesser reason for it. */
export const TRUST_LOW = 80;
/** A number and the points for it, straight lines in between: a small difference in a number is a small one in points. */
type Curve = readonly (readonly [value: number, points: number])[];
/** Most professionals have an aim of 83 to 97, a TTD of 534 to 418 ms and a preaim of 10.7 to 7.3° (docs/pro-metrics). */
const CURVES: Record<"aim" | "ttd" | "preaim", Curve> = {
  aim: [[86, 0], [93, 20], [100, 30]],
  ttd: [[490, 0], [447, 25], [365, 50], [300, 60]],
  preaim: [[7.5, 0], [6.5, 20], [5, 35], [3, 45]],
};
/** At least this much for a number csst.at itself shows in a colour, wherever it draws its lines now. */
const COLOURED: Record<keyof typeof CURVES, Record<CsstTone, number>> = {
  aim: { orange: 0, red: 30 }, ttd: { orange: 25, red: 50 }, preaim: { orange: 0, red: 20 },
};
/** CSRep's trust just under TRUST_LOW, and at 0; the same for its statistical trust when the trust itself is fine. */
const DISTRUST = [45, 65] as const, STATS_DOUBT = [25, 40] as const;
/** Numbers of fewer matches than this count for less, in proportion. */
const FEW_MATCHES = 10;
/** Statistical trust up to this with a number csrep.gg shows in orange or red makes a player HIGH (the person's rule of 2026-12-23). */
export const STATS_LOW = 85;
/** A match CSRep's Overwatch convicted the player for counts in full for two months. */
const CONVICTED_DAYS = 61;
/** A FACEIT ban for something other than cheating. */
const OTHER_BAN = 10;
/** The class begins at so many points. */
export const CLASS_FROM = { VERY_HIGH: 70, HIGH: 45, ELEVATED: 20 } as const;
/** Where csst.at's colours change, read off 24 of its pages on 2026-12-18: for numbers without one. It gives none to numbers of a few matches. */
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
  /** CSRep has something serious against the player ("trust"), or only doubts their statistics. */
  doubt: "trust" | "stats" | null;
}

/** What the rule reads of a player. */
export interface Judged {
  csst?: CsstSummary | null;
  csrep?: CsrepSummary | null;
  detail?: PlayerDetail | null;
}

/** As shown on the page, so the same number is judged the same wherever it came from; 0 is no measurement. */
const shown = (v: number | null | undefined, digits: number): number | null => (v != null && v > 0 ? Number(v.toFixed(digits)) : null);

/** Aim, preaim and time to damage: csst.at's, else Leetify's, whose numbers csst.at shows. */
export function aimNumbers({ csst, detail }: Judged): { aim: number | null; preaim: number | null; ttd: number | null } {
  const m = detail?.metrics;
  return { aim: shown(csst?.aim, 0) ?? shown(m?.aim, 0), preaim: shown(csst?.preaim, 1) ?? shown(m?.preaim, 1), ttd: shown(csst?.reactionMs, 0) ?? shown(m?.reactionMs, 0) };
}

/** Whole days since the last FACEIT match; null when there was none, undefined when csst.at hasn't said or doesn't give the date. */
export function faceitDays(csst: CsstSummary | null | undefined, now = Date.now()): number | null | undefined {
  if (!csst || csst.faceitPending) return undefined;
  const at = csst.faceitLastMatch ? Date.parse(csst.faceitLastMatch) : NaN;
  if (Number.isFinite(at)) return Math.max(0, Math.floor((now - at) / DAY_MS));
  return csst.faceitElo || csst.faceitMatches ? undefined : null;
}

const comma = (v: number, digits: number) => v.toFixed(digits).replace(".", ",");

/** The points a curve gives a value; the better end is the last. */
function along(curve: Curve, value: number): number {
  const up = curve[1][0] > curve[0][0], past = (x: number) => (up ? value >= x : value <= x);
  if (!past(curve[0][0])) return 0;
  const i = curve.findIndex(([x]) => !past(x));
  if (i === -1) return curve[curve.length - 1][1];
  const [x0, y0] = curve[i - 1], [x1, y1] = curve[i];
  return Math.round(y0 + ((value - x0) / (x1 - x0)) * (y1 - y0));
}

/** Points for a trust under `line`: the first just under it, the second at 0. */
const under = (trust: number, [least, most]: readonly [number, number], line = TRUST_LOW) => Math.round(least + ((line - Math.max(0, trust)) / line) * (most - least));

const BAN_REASONS: Record<string, string> = { smurfing: "смурфинг", "platform abuse": "нарушение правил" };

/**
 * What CSRep has against the player, the heaviest of it alone, and why. A low trust without a known reason counts by itself;
 * a FACEIT ban for something other than cheating explains it, and is little.
 */
function csrepDoubt(r: CsrepSummary | null | undefined, faceit: number | null | undefined, now: number): { points: number; text: string; kind: "trust" | "stats" | null } {
  const trust = r?.trustScore ?? null, stat = r?.statisticalTrust ?? null, ban = r?.faceitBan, found: { points: number; text: string; kind: "trust" | "stats" | null }[] = [];
  if (r?.convicted) {
    const at = r.convicted.at ? Date.parse(r.convicted.at) : NaN, days = Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / DAY_MS)) : null;
    const full = days !== null && days <= CONVICTED_DAYS && !(faceit != null && faceit < FACEIT_FRESH_DAYS);
    found.push({ points: full ? CLASS_FROM.VERY_HIGH : CLASS_FROM.HIGH, kind: "trust", text: `CSRep: признан читером, ${days === null ? "не удалось узнать дату" : `матч ${agoDays(days)}`}` });
  }
  if (ban?.cheating) found.push({ points: CLASS_FROM.HIGH, kind: "trust", text: "Бан FACEIT за читы" });
  if (stat !== null && stat <= STATS_LOW && r?.coloured?.length)
    found.push({ points: under(stat, DISTRUST, STATS_LOW), kind: "trust", text: `CSRep не доверяет статистике: ${Math.round(stat)} из 100, есть подсвеченные цифры` });
  else if (stat !== null && stat < TRUST_LOW) found.push({ points: under(stat, STATS_DOUBT), kind: "stats", text: `CSRep не доверяет статистике: ${Math.round(stat)} из 100` });
  const other = ban && !ban.cheating ? { points: OTHER_BAN, kind: null, text: `Бан FACEIT: ${BAN_REASONS[ban.reason.toLowerCase()] ?? (ban.reason || "причина не указана")}` } : null;
  if (trust !== null && trust < TRUST_LOW && !found.some((x) => x.kind === "trust") && !(other && !found.length && (r?.anomaliesScore ?? 100) >= TRUST_LOW))
    found.push({ points: under(trust, DISTRUST), kind: "trust", text: `CSRep не доверяет: ${Math.round(trust)} из 100` });
  if (other) found.push(other);
  return found.reduce((a, b) => (b.points > a.points ? b : a), { points: 0, text: "", kind: null });
}

export function verdictOf(p: Judged, now = Date.now()): Verdict {
  const { aim, preaim, ttd } = aimNumbers(p);
  const tones = { aim: p.csst?.aim ? p.csst.tones?.aim : undefined, ttd: p.csst?.reactionMs ? p.csst.tones?.reaction : undefined, preaim: p.csst?.preaim ? p.csst.tones?.preaim : undefined };
  const pointsOf = (key: keyof typeof CURVES, value: number | null) =>
    value === null ? 0 : Math.max(along(CURVES[key], value), tones[key] ? COLOURED[key][tones[key]] : 0);
  const counted = [
    { text: `Aim ${aim}`, points: pointsOf("aim", aim) },
    { text: `TTD ${ttd} мс`, points: pointsOf("ttd", ttd) },
    { text: `preaim ${comma(preaim ?? 0, 1)}°`, points: pointsOf("preaim", preaim) },
  ].filter((x) => x.points > 0);
  const raw = Math.min(100, counted.reduce((sum, x) => sum + x.points, 0));

  const days = faceitDays(p.csst, now);
  const plays = days != null && days <= FACEIT_ACTIVE_DAYS;
  const offFaceit = days !== undefined && !plays;
  /** Played once, not for a long time: marked whatever the numbers, though it changes the class only of strong ones. */
  const lapsed = days != null && !plays;
  /** Numbers FACEIT has to explain. */
  const raised = raw >= CLASS_FROM.ELEVATED;

  const trust = p.csrep?.trustScore ?? null, against = csrepDoubt(p.csrep, days, now);
  const distrusted = against.kind === "trust", doubt = against.points > 0;

  const matches = p.detail?.metrics?.totalMatches ?? null;
  const few = matches !== null && matches > 0 && matches < FEW_MATCHES;
  const weighed = few ? Math.round((raw * matches) / FEW_MATCHES) : raw;
  // While csst.at hasn't said about FACEIT, it may yet explain the numbers: nobody is HIGH for them, and nobody VERY_HIGH.
  const waiting = days === undefined;
  const forCsrep = against.points;
  // The person's rule of 2026-12-22: anything red on csst.at is HIGH at least. Without its colour, by where it draws the line,
  // unless the colour is missing for want of matches.
  const red = Object.values(tones).includes("red")
    || (!few && ((!tones.preaim && preaim !== null && preaim <= PREAIM_RED_DEG) || (!tones.ttd && ttd !== null && ttd <= TTD_RED_MS)));
  // The person's rule of 2026-12-23: such numbers stay in sight unless the FACEIT match is of these days.
  const eased = plays && days >= FACEIT_FRESH_DAYS && (red || weighed >= CLASS_FROM.HIGH);
  const forNumbers = eased ? CLASS_FROM.ELEVATED : plays ? 0 : waiting ? Math.min(weighed, CLASS_FROM.ELEVATED) : red ? Math.max(weighed, CLASS_FROM.HIGH - forCsrep) : weighed;
  // A conviction doesn't wait for a FACEIT date csst.at doesn't have, only for its answer.
  const settled = !waiting || (forCsrep >= CLASS_FROM.VERY_HIGH && !!p.csst && !p.csst.faceitPending);
  const score = Math.min(settled ? 100 : (distrusted ? CLASS_FROM.VERY_HIGH : CLASS_FROM.HIGH) - 1, forNumbers + forCsrep);
  const worth = (points: number) => (points ? { points } : {});

  const steps: VerdictStep[] = [];
  const nothing = aim === null && preaim === null && ttd === null;
  // How the points add up, when they are simply added.
  const list = counted.map((x) => (counted.length > 1 && forNumbers === counted.reduce((sum, y) => sum + y.points, 0) ? `${x.text} (+${x.points})` : x.text)).join(", ");
  const lack = few && forNumbers ? `мало матчей (${matches}), баллов меньше` : "";
  if (nothing) steps.push({ tone: "plain", text: "На csst.at нет статистики" });
  else if (!raised) steps.push(forNumbers ? { tone: "plain", text: `${list}: ${lack || "чуть выше обычного"}`, points: forNumbers } : { tone: "ok", text: "Цифры обычные" });
  else {
    steps.push({ tone: "bad", text: `${list}: ${lack || (raw >= CLASS_FROM.VERY_HIGH ? "запредельные цифры" : raw >= CLASS_FROM.HIGH ? "сильные цифры" : red ? "есть запредельная цифра" : "цифры выше обычного")}`, ...worth(forNumbers) });
    steps.push(days === undefined ? { tone: "plain", text: p.csst && !p.csst.faceitPending ? "Когда играл на FACEIT, неизвестно" : "Про FACEIT csst.at ещё не ответил" }
      : days === null ? { tone: "bad", text: "На FACEIT не играет" }
      : eased ? { tone: "plain", text: `Играл на FACEIT, но последний матч ${agoDays(days)}: баллов меньше, но не ноль` }
      : plays ? { tone: "ok", text: `Играл на FACEIT: последний матч ${agoDays(days)}` }
      : { tone: "bad", text: `Последний матч на FACEIT ${agoDays(days)}` });
  }
  if (!raised && lapsed) steps.push({ tone: "bad", text: `Последний матч на FACEIT ${agoDays(days)}` });
  if (trust === null && !doubt) steps.push({ tone: "plain", text: p.csrep ? "CSRep ещё не поставил оценку" : "CSRep ещё не ответил" });
  else if (doubt) steps.push({ tone: "bad", text: against.text, points: forCsrep });
  else steps.push({ tone: "ok", text: `CSRep не против: ${Math.round(trust!)} из 100` });

  const classification: EvidenceClass = score >= CLASS_FROM.VERY_HIGH ? "VERY_HIGH"
    : score >= CLASS_FROM.HIGH ? "HIGH"
    : score >= CLASS_FROM.ELEVATED ? "ELEVATED"
    : nothing ? "INSUFFICIENT_DATA" : "NORMAL";
  return {
    classification, score, steps,
    marks: {
      aim: aim !== null && aim >= AIM_STRONG, preaim: tones.preaim ? tones.preaim === "red" : preaim !== null && preaim <= PREAIM_RED_DEG,
      ttd: tones.ttd !== undefined || (ttd !== null && ttd <= TTD_ORANGE_MS),
      trust: distrusted, faceit: lapsed || (raised && offFaceit),
    },
    explained: raised && plays && !eased,
    doubt: against.kind,
  };
}
