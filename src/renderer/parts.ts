// How a player's numbers are worded. Pure functions.

import type { Encounters, PlayerDetail, PlayerMetrics } from "../shared/types";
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

/** A Leetify number for display: as the API sent it, only rounded; "–" when the API sent none. */
export function show(v: number | null | undefined, digits = 0, unit = ""): string {
  return v == null ? "–" : `${v.toFixed(digits)}${unit}`;
}

/**
 * Clutch rating for display: multiply by 100, show as "+N.N" or "-N.N". Leetify's clutch rating is centred on zero, so
 * below-average players have a negative one. A value that rounds to zero is shown as "+0.0", never "-0.0".
 */
export function clutchDisplay(v: number | null | undefined): string {
  if (v == null) return "–";
  const abs = Math.abs(v * 100).toFixed(1);
  return v < 0 && abs !== "0.0" ? `-${abs}` : `+${abs}`;
}

/** Leetify rating for display: show with +/- prefix, e.g. "+3.54" or "-1.55". */
export function ratingDisplay(v: number | null | undefined, digits = 2): string {
  if (v == null) return "–";
  const abs = Math.abs(v).toFixed(digits);
  return v >= 0 ? `+${abs}` : `-${abs}`;
}

/** Axis level for Time to Damage (ms, lower is better). */
export function ttdLevel(ms: number | null | undefined): string {
  if (ms == null) return "";
  if (ms <= 470) return "HIGH";
  if (ms <= 565) return "MEDIUM";
  return "LOW";
}

/** Axis level for Crosshair Placement (degrees, lower is tighter). */
export function cspLevel(deg: number | null | undefined): string {
  if (deg == null) return "";
  if (deg <= 8.8) return "HIGH";
  if (deg <= 9.4) return "MEDIUM";
  return "LOW";
}

/** Axis level for Headshot Accuracy (%). */
export function hsAccuracyLevel(pct: number | null | undefined): string {
  if (pct == null) return "";
  if (pct >= 23) return "HIGH";
  if (pct >= 19) return "MEDIUM";
  return "LOW";
}

/** Axis level for Headshot Kills (% of kills that were headshots, csst.at's "HS kills"): below 50 LOW, 50 to 58 MEDIUM, 58 or above HIGH. */
export function hsKillsLevel(pct: number | null | undefined): string {
  if (pct == null) return "";
  if (pct >= 58) return "HIGH";
  if (pct >= 50) return "MEDIUM";
  return "LOW";
}

/**
 * The headshot row of a card: the share of shots that hit the head ("Headshot accuracy", from Leetify's API and from
 * csst.at's accuracy tooltip), or when that is missing the share of kills that were headshots ("Headshot kills", csst.at's
 * "HS kills"): two metrics, each with its own label and tiers.
 */
export function headshotFact(m: PlayerMetrics): { label: string; value: string; level: string } {
  if (m.headAccuracy == null && m.headshotKills != null)
    return { label: "Убийства в голову", value: show(m.headshotKills, 1, "%"), level: hsKillsLevel(m.headshotKills) };
  return { label: "Точность в голову", value: show(m.headAccuracy, 1, "%"), level: hsAccuracyLevel(m.headAccuracy) };
}

/** Axis level for Spray Accuracy (%). */
export function sprayAccuracyLevel(pct: number | null | undefined): string {
  if (pct == null) return "";
  if (pct >= 43) return "HIGH";
  if (pct >= 37) return "MEDIUM";
  return "LOW";
}

/** Axis level for Spotted Accuracy (%). */
export function spottedAccuracyLevel(pct: number | null | undefined): string {
  if (pct == null) return "";
  if (pct >= 40) return "HIGH";
  if (pct >= 35) return "MEDIUM";
  return "LOW";
}

/**
 * The matches row of a card. Leetify's API says how many matches the profile covers. For a player from csst.at it is
 * "30 / 43%", the matches and the win rate over them: that fallback has no match list to show the win rate next to.
 */
export function matchesFact(d: PlayerDetail): { label: string; value: string } {
  const m = d.metrics;
  if (d.source === "csst.at") return { label: "Матчи / винрейт", value: `${show(m.totalMatches)} / ${winrateDisplay(m.winrate)}` };
  return { label: "Матчей на Leetify", value: show(m.totalMatches) };
}

/** Win rate for display: multiply by 100, round to nearest integer, show as "XX%". */
export function winrateDisplay(v: number | null | undefined): string {
  if (v == null) return "–";
  return `${Math.round(v * 100)}%`;
}
