// How CSRep.GG's and csst.at's numbers are worded and coloured on a player's card. Pure functions, tested in
// test/site-facts.test.ts.

import type { CsrepAnomaly, CsstSummary } from "../shared/types";

export type Tone = "good" | "neutral" | "warn" | "bad";

/** CSRep's scores from this level are shown green; from TRUST_WARN orange; below it red. */
const TRUST_GOOD = 80;
const TRUST_WARN = 50;

export { plural } from "../shared/plural";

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

/** CSRep's anomaly checks in Russian; a check the app doesn't know keeps its own name. */
const ANOMALY_NAMES: Record<string, string> = {
  "Skill-group Expectations": "Не по рангу",
  "Match Manipulation": "Манипуляция матчами",
  "Lobby Quality": "Качество лобби",
  "Medal Boosting": "Буст медалей",
};
const IMPACTS: Record<string, string> = { no: "нет", low: "низкое", medium: "среднее", moderate: "среднее", high: "высокое", severe: "сильное", critical: "критическое" };

export const anomalyName = (a: CsrepAnomaly): string => ANOMALY_NAMES[a.name] ?? a.name;
export const anomalyImpact = (a: CsrepAnomaly): string => IMPACTS[a.impact.toLowerCase()] ?? a.impact;

export function anomalyText(a: CsrepAnomaly): string {
  return `${anomalyName(a)}: ${anomalyImpact(a)}`;
}

/** The anomaly checks that found something (an impact other than "No"). */
export function notableAnomalies(list: CsrepAnomaly[] | undefined): CsrepAnomaly[] {
  return (list ?? []).filter((a) => a.impact.toLowerCase() !== "no");
}

/** CSRep's 0-100 scores (trust, statistical trust, account flags, anomalies): 100 is clean. */
export function scoreTone(score: number | null | undefined): Tone {
  return score == null ? "neutral" : trustTone(score);
}

/** csst.at's aim, crosshair placement, time to damage and K/D (Leetify's, else FACEIT's), as shown on a player's card. */
export function csstLine(c: CsstSummary): { label: string; value: string }[] {
  const fmt = (v: number | null | undefined, digits: number, unit = "") => (v == null ? "–" : `${v.toFixed(digits)}${unit}`);
  return [
    { label: "Aim", value: fmt(c.aim, 1) },
    { label: "Preaim", value: fmt(c.preaim, 1, "°") },
    { label: "TTD", value: fmt(c.reactionMs, 0, " мс") },
    { label: "K/D", value: fmt(c.kd ?? c.faceitKd, 2) },
  ];
}
