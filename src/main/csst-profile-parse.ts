// Parses a csst.at player page (https://csst.at/profile/<steamId>) into the summary the player list shows: Premier,
// FACEIT, the Steam account, and the Leetify numbers csst.at mirrors.
//
// Pure JS, no Electron: tested against fixtures/csst-profile.html (the blocks read here, from a real page). Every field is
// found by an anchor csst.at uses for its own scripts (element ids, data-* attributes, aria-labels, <time datetime>),
// never by position, and a field that isn't there is null rather than a guess.

import type { CsstSummary, CsstTone } from "../shared/types";
import { isChallengeDocument } from "./cloudflare";
import { innerHtmlOf, parseCsstAtHtml, textOf } from "./csst-parse";

/** How far past the FACEIT ELO the rest of the FACEIT block may reach, at most. */
const FACEIT_BLOCK_CHARS = 8000;

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/** "26 ,235" (csst.at splits thousands into their own span) and "5,811" are both plain numbers. */
function toNumber(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const n = Number(raw.replace(/\s+(?=,)/g, "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** The number when it is above zero, else null. */
const positive = (n: number | null): number | null => (n !== null && n > 0 ? n : null);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The visible text of the <p> right after a <p>label</p>, inside `html`; null when the label isn't there. */
function valueAfterLabel(html: string, label: string): string | null {
  const re = new RegExp(`>\\s*${escapeRegExp(label)}\\s*</p>\\s*<p[^>]*>([\\s\\S]*?)</p>`, "i");
  const m = re.exec(html);
  return m ? stripTags(m[1]) : null;
}

/** The datetime of the first <time> after a <p>label</p>, inside `html`. */
function dateAfterLabel(html: string, label: string): string | null {
  const re = new RegExp(`>\\s*${escapeRegExp(label)}\\s*</p>[\\s\\S]{0,400}?datetime="([^"]+)"`, "i");
  return re.exec(html)?.[1] ?? null;
}

function playerName(html: string): string | null {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  if (!title) return null;
  const name = decodeEntities(title).split(/\s+[—–-]\s+CS2 Stats/i)[0]?.trim();
  return name && !/csst\.at/i.test(name) ? name : null;
}

function premier(html: string): { now: number | null; peak: number | null } {
  const now = toNumber(/Premier rating over the last \d+ rated match(?:es)?:\s*([\d,]+)\s+now/i.exec(html)?.[1]);
  const range = /<dt[^>]*>\s*Range\s*<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/i.exec(html)?.[1];
  const values = range
    ? (stripTags(range).replace(/\s+(?=,)/g, "").match(/\d[\d,]*/g) ?? []).map(toNumber).filter((n): n is number => n !== null)
    : [];
  return { now, peak: values.length ? Math.max(...values) : null };
}

/** The CS2 FACEIT block: it starts at the ELO csst.at marks for its header and ends at the next page slot. */
function faceit(html: string): Pick<CsstSummary, "faceitElo" | "faceitLevel" | "faceitMatches" | "faceitWinrate" | "faceitKd" | "faceitHsPct" | "faceitAdr" | "faceitLastMatch"> {
  const none = { faceitElo: null, faceitLevel: null, faceitMatches: null, faceitWinrate: null, faceitKd: null, faceitHsPct: null, faceitAdr: null, faceitLastMatch: null };
  const start = html.indexOf('data-header-rank="faceit"');
  if (start === -1) return none;
  const slotEnd = html.indexOf('data-slot="', start);
  const block = html.slice(start, slotEnd === -1 ? start + FACEIT_BLOCK_CHARS : Math.min(slotEnd, start + FACEIT_BLOCK_CHARS));
  // An account with too few FACEIT matches has no level yet: csst.at then shows level 0 and Elo 0, which are no rating.
  const elo = positive(toNumber(/^[^>]*>\s*([\d,]+)/.exec(block)?.[1]));
  const level = positive(toNumber(/alt="Faceit level (\d+)"/i.exec(block)?.[1]));
  const pct = (label: string) => toNumber(valueAfterLabel(block, label)?.match(/[\d.]+/)?.[0]);
  return {
    faceitElo: elo,
    faceitLevel: level,
    faceitMatches: toNumber(valueAfterLabel(block, "Matches")?.match(/[\d,]+/)?.[0]),
    faceitWinrate: pct("Win rate"),
    faceitKd: pct("K/D"),
    faceitHsPct: pct("HS %"),
    faceitAdr: pct("ADR"),
    faceitLastMatch: dateAfterLabel(block, "Last match"),
  };
}

/** The Steam block: account creation, Steam XP level, commendations and country, found around its own ids. */
function steam(html: string, steamId: string): Pick<CsstSummary, "steamCreatedAt" | "xpLevel" | "commendations" | "country"> {
  const commendationsAt = html.indexOf(`id="commendations-${steamId}"`);
  const xpAt = html.indexOf(`id="xp-level-${steamId}"`);
  // The Steam block's "Registered" is the last one before its commendations (FACEIT has a "Registered" of its own, later).
  const head = commendationsAt !== -1 ? html.slice(0, commendationsAt) : xpAt !== -1 ? html.slice(0, xpAt) : html;
  const registered = [...head.matchAll(/>\s*Registered\s*<\/p>[\s\S]{0,400}?datetime="([^"]+)"/gi)];
  const steamCreatedAt = registered.length ? registered[registered.length - 1][1] : null;

  const xpText = textOf(html, `xp-level-${steamId}`);
  const xpLevel = toNumber(xpText?.match(/XP level\s+(\d[\d,]*)/i)?.[1]);

  const commendationsHtml = innerHtmlOf(html, `commendations-${steamId}`);
  const counts = [...(commendationsHtml ?? "").matchAll(/<span[^>]*>\s*(\d[\d,]*)\s*<\/span>/g)].map((m) => toNumber(m[1]) ?? 0);
  const commendations = counts.length ? counts.reduce((a, b) => a + b, 0) : null;

  const countryFrom = commendationsAt !== -1 ? commendationsAt : 0;
  const countryTo = xpAt !== -1 && xpAt > countryFrom ? xpAt : countryFrom + 4000;
  const country = /Country\s*<\/p>[\s\S]{0,200}?data-tip="([A-Z]{2})"/.exec(html.slice(countryFrom, countryTo))?.[1] ?? null;

  return { steamCreatedAt, xpLevel, commendations, country };
}

/** The colour csst.at gives a number: a class on the element or inside it. */
function toneOf(html: string, id: string): CsstTone | undefined {
  const at = html.indexOf(`id="${id}"`);
  if (at === -1) return undefined;
  const tag = html.slice(html.lastIndexOf("<", at), html.indexOf(">", at)); // enough of it: the class comes before any ">"
  return /\btext-(orange|red)-\d+/.exec(`${tag} ${innerHtmlOf(html, id) ?? ""}`)?.[1] as CsstTone | undefined;
}

function tones(html: string, steamId: string): CsstSummary["tones"] {
  const found = { aim: toneOf(html, `leetify-aim-${steamId}`), preaim: toneOf(html, `leetify-preaim-${steamId}`), reaction: toneOf(html, `leetify-reaction-time-${steamId}`) };
  return Object.fromEntries(Object.entries(found).filter(([, t]) => t)) as CsstSummary["tones"];
}

/** The page's FACEIT block is still a spinner, or isn't where it was: either way the page doesn't say there is no FACEIT. */
function faceitPending(html: string): boolean {
  const from = html.indexOf('data-slot="faceit"');
  const to = html.indexOf('data-slot="', from + 1);
  return from === -1 || html.slice(from, to === -1 ? undefined : to).includes("provider-loader");
}

/** Parses csst.at's player page; null for a challenge page or a page that says nothing about the player. */
export function parseCsstProfile(html: string, steamId: string): CsstSummary | null {
  if (!html || !/^\d{17}$/.test(steamId)) return null;
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  if (isChallengeDocument(decodeEntities(title), html)) return null;

  const leetify = parseCsstAtHtml(html, steamId);
  const rated = premier(html);
  const summary: CsstSummary = {
    name: playerName(html),
    premier: rated.now,
    premierPeak: rated.peak,
    ...faceit(html),
    ...steam(html, steamId),
    kd: toNumber(textOf(html, `leetify-kd-${steamId}`)?.replace(/\s*\bbeats\b[\s\S]*$/i, "").match(/[\d.]+(?=\D*$)/)?.[0]),
    aim: leetify?.rating?.aim ?? null,
    preaim: leetify?.stats?.preaim ?? null,
    reactionMs: leetify?.stats?.reaction_time_ms ?? null,
    leetifyRating: leetify?.ranks?.leetify ?? null,
    hsKills: leetify?.stats?.headshot_kill_percentage ?? null,
  };

  const { name: _name, ...facts } = summary;
  const anything = Object.values(facts).some((v) => v !== null);
  return anything ? { ...summary, tones: tones(html, steamId), faceitPending: faceitPending(html) } : null;
}
