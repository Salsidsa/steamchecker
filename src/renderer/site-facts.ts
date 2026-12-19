// How CSRep.GG's and csst.at's numbers are worded. Pure functions, tested in
// test/site-facts.test.ts.

import type { CsrepAnomaly } from "../shared/types";

export { plural } from "../shared/plural";

/** 12345 as "12 345", with a narrow no-break space between the thousands. */
export function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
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

/** The anomaly checks that found something (an impact other than "No"). */
export function notableAnomalies(list: CsrepAnomaly[] | undefined): CsrepAnomaly[] {
  return (list ?? []).filter((a) => a.impact.toLowerCase() !== "no");
}
