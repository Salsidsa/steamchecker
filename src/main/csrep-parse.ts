// Pure HTML parser for https://csrep.gg/player/<steamId> server-side rendered pages.

import type { CsrepAnomaly, CsrepConviction, FaceitBan } from "../shared/types";

/** The <meta> csrep.ts leaves in the page with what the page itself doesn't say. */
export const MORE_NAME = "steamchecker-more";

export interface CsrepProfile {
  steamId: string;
  /** The anomaly checks of the page's Anomalies section, with their impact. */
  anomalies?: CsrepAnomaly[];
  trustScore: number | null;
  bansCount: number;
  flagsCount: number;
  cs2Hours: number | null;
  inventoryUsd: number | null;
  reactionMs: number | null;
  preaim: number | null;
  aimAccuracy: number | null;
  headAccuracy: number | null;
  statisticalTrust: number | null;
  accountFlagsScore: number | null;
  anomaliesScore: number | null;
  accountBonusPct: number | null;
  kdRatio: number | null;
  adr: number | null;
  hltvRating: number | null;
  kastPct: number | null;
  wallbangKillPct: number | null;
  smokeKillPct: number | null;
  /** Undefined when the page couldn't be asked for these. */
  convicted?: CsrepConviction | null;
  /** CSRep's Overwatch case against a convicted player. */
  caseUrl?: string | null;
  faceitBan?: FaceitBan | null;
  coloured?: string[];
}

function htmlToText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A number as csrep.gg's page shows it, whatever the browser's locale: "1,54" and "1.54" (a decimal comma or point),
 * "1,383" and "1 383" (thousands). A comma followed by exactly three digits groups thousands; any other comma is decimal.
 */
export function parseNum(raw: string | undefined): number | null {
  if (!raw) return null;
  let s = raw.replace(/[\s\u00a0\u202f]/g, "").replace(/[.,]+$/, "");
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", "."); // "1.383" (de)
  else if (/^\d+,\d+$/.test(s)) s = s.replace(",", ".");
  const n = Number(s);
  return s !== "" && Number.isFinite(n) ? n : null;
}

/** A number in the page's text: digits with thousands spaces or separators and a decimal comma or point. */
const NUM = "(\\d(?:(?:[\\d.,\\u00a0\\u202f]|\\s(?=\\d{3}\\b))*\\d)?)";
const after = (label: string, unit = "") => new RegExp(`${label}\\s+${NUM}\\s*${unit}`, "i");

/** A list of "<check> <level> Impact" (the Anomalies section), read from just after its heading. */
function parseAnomalies(text: string): CsrepAnomaly[] {
  // "Anomalies 99" is the breakdown's score; the section's heading is followed by its first check's name.
  const start = text.search(/Anomalies\s+(?=[A-Za-z])/);
  if (start === -1) return [];
  const section = text.slice(start + "Anomalies".length, start + 800);
  const out: CsrepAnomaly[] = [];
  const re = /\s*([A-Z][\w-]*(?:\s+[A-Z][\w-]*)*?)\s+(\w+)\s+Impact\b/y;
  let m: RegExpExecArray | null;
  while ((m = re.exec(section))) out.push({ name: m[1], impact: m[2] });
  return out;
}

const CHEATING = /cheat|hack/i;
const onSite = (v: unknown, path: string): string | null => {
  try {
    const u = new URL(String(v), "https://csrep.gg");
    return u.origin === "https://csrep.gg" && u.pathname.startsWith(path) ? u.origin + u.pathname : null;
  } catch {
    return null;
  }
};

/** What csrep.ts left in the page's <meta>. */
function moreOf(html: string): Record<string, unknown> {
  const tag = html.match(new RegExp(`<meta[^>]*name="${MORE_NAME}"[^>]*>`))?.[0], content = tag?.match(/content="([^"]*)"/)?.[1];
  if (!content) return {};
  try {
    const m: unknown = JSON.parse(content.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
    return m && typeof m === "object" ? (m as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** What stands behind the flags and the FACEIT ban, and the coloured numbers. */
export function parseMore(html: string): Pick<CsrepProfile, "convicted" | "caseUrl" | "faceitBan" | "coloured"> {
  const m = moreOf(html), out: ReturnType<typeof parseMore> = {}, ban = m.faceitBan as { reason?: unknown } | null | undefined;
  if (typeof m.convicted === "boolean") out.convicted = m.convicted ? { at: null } : null;
  if (m.convicted === true) out.caseUrl = onSite(m.caseUrl, "/overwatch/cases/");
  if (ban === null) out.faceitBan = null;
  else if (typeof ban?.reason === "string") out.faceitBan = { reason: ban.reason, cheating: CHEATING.test(ban.reason) };
  if (Array.isArray(m.coloured)) out.coloured = m.coloured.filter((x): x is string => typeof x === "string");
  return out;
}

/** The day a match's page says it was played (ISO); null on another page. */
export function playedAt(html: string): string | null {
  const v = moreOf(html).playedAt;
  return typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null;
}

/** The match an Overwatch case's page is about. */
export const matchLink = (html: string): string | null => onSite(html.match(/<a\b[^>]*href="([^"]*\/match\/[^"]+)"/)?.[1] ?? "", "/match/");

/** Parses a rendered csrep.gg/player/<steamId> HTML document into a CsrepProfile, or null if unusable. */
export function parseCsrepHtml(html: string, steamId: string): CsrepProfile | null {
  if (!html || html.includes("_cf_chl_opt") || html.includes("challenges.cloudflare.com")) return null;
  const text = htmlToText(html);
  if (!text || /player not found/i.test(text)) return null;

  // Allow tooltip/icon text (e.g. "Trust Score ? 99 %") between the label and percentage.
  const trustMatch = text.match(/Trust Score\b[\s\S]{0,40}?(\d{1,3})\s*%/i);
  const trustScore = trustMatch ? parseNum(trustMatch[1]) : null;

  const statTrustMatch = text.match(after("Statistical Trust"));
  const statisticalTrust = parseNum(statTrustMatch?.[1]);

  const acctFlagsMatch = text.match(after("Account Flags"));
  const accountFlagsScore = parseNum(acctFlagsMatch?.[1]);

  const anomaliesMatch = text.match(after("Anomalies"));
  const anomaliesScore = parseNum(anomaliesMatch?.[1]);

  const bonusMatch = text.match(/Account Bonus\s+\+?(-?\d{1,3})\s*%/i);
  const accountBonusPct = parseNum(bonusMatch?.[1]);

  // Header buttons appear before Stats Overview (e.g. "1 Ban 0 Flags 0 Bans").
  const overviewIdx = text.search(/Stats Overview/i);
  const headerSlice = overviewIdx > 0 ? text.slice(0, overviewIdx) : text.slice(0, 1200);
  const banMatches = Array.from(headerSlice.matchAll(/\b(\d+)\s+Bans?\b/gi), (m) => Number(m[1]));
  const bansCount = banMatches.length > 0 ? Math.max(...banMatches) : 0;

  const flagMatch = headerSlice.match(/\b(\d+)\s+Flags?\b/i);
  const flagsCount = flagMatch ? Number(flagMatch[1]) : 0;

  const playtimeMatch = text.match(after("Playtime", "h\\b"));
  const cs2Hours = parseNum(playtimeMatch?.[1]);

  const invMatch = text.match(new RegExp(`Inventory\\s+\\$${NUM}`, "i"));
  const inventoryUsd = parseNum(invMatch?.[1]);

  const ttdMatch = text.match(after("Time to Damage", "ms"));
  const reactionMs = parseNum(ttdMatch?.[1]); // not its "Reaction Time": another number, a third lower

  const preaimMatch = text.match(after("Preaim", "°"));
  const preaim = parseNum(preaimMatch?.[1]);

  const aimMatch = text.match(after("Aim Accuracy", "%"));
  const aimAccuracy = parseNum(aimMatch?.[1]);

  const headMatch = text.match(after("Head Accuracy", "%"));
  const headAccuracy = parseNum(headMatch?.[1]);

  const kdRatio = parseNum(text.match(after("K\\/D Ratio"))?.[1]);
  const adr = parseNum(text.match(after("\\bADR"))?.[1]);
  const hltvRating = parseNum(text.match(after("HLTV Rating(?:\\s*2\\.0)?"))?.[1]);
  const kastPct = parseNum(text.match(after("\\bKAST", "%"))?.[1]);
  const wallbangKillPct = parseNum(text.match(after("Wallbang Kill\\s*%", "%"))?.[1]);
  const smokeKillPct = parseNum(text.match(after("Smoke Kill\\s*%", "%"))?.[1]);

  const hasSignal =
    trustScore !== null ||
    cs2Hours !== null ||
    inventoryUsd !== null ||
    reactionMs !== null ||
    kdRatio !== null ||
    hltvRating !== null ||
    banMatches.length > 0 ||
    flagMatch !== null;
  if (!hasSignal) return null;

  return {
    steamId,
    anomalies: parseAnomalies(text),
    trustScore,
    bansCount,
    flagsCount,
    cs2Hours,
    inventoryUsd,
    reactionMs,
    preaim,
    aimAccuracy,
    headAccuracy,
    statisticalTrust,
    accountFlagsScore,
    anomaliesScore,
    accountBonusPct,
    kdRatio,
    adr,
    hltvRating,
    kastPct,
    wallbangKillPct,
    smokeKillPct,
    ...parseMore(html),
  };
}
