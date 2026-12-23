// CSRep.GG's player pages, https://csrep.gg/player/<steamId>, read through browser-fetch.ts: Electron's own Chromium
// session, which keeps the cf_clearance cookie the person earned by passing Cloudflare's check once.

import type { CsrepSummary } from "../shared/types";
import type { FetchImpl, WindowLimit } from "./cloudflare";
import { STATS_LOW } from "../shared/verdict";
import { MORE_NAME, matchLink, parseCsrepHtml, playedAt, type CsrepProfile } from "./csrep-parse";
import { askEach, missed, NOTHING, type PlayerAnswer, type PlayerAnswers, type PlayerSource } from "./player-source";
import { readSitePage } from "./site-page";

export type { CsrepProfile } from "./csrep-parse";

const PLAYER_PAGE = "https://csrep.gg/player";
/** One page, with room for a hidden window to pass Cloudflare's check first (browser-fetch.ts). */
const PAGE_TIMEOUT_MS = 45_000;
const DELAY_MS = 1000;
/** The numbers of the page's Stats Overview, which csrep.gg shows in orange or red when they are unusual. */
const STAT_LABELS = ["Time to Damage", "Reaction Time", "Crosshair Placement", "Preaim", "K/D Ratio", "ADR", "Aim Accuracy", "Head Accuracy", "Wallbang Kill %", "Smoke Kill %", "HLTV Rating 2.0", "KAST"];
/**
 * The pages csrep.gg lets one visitor open in a window before it says "too many requests": five in a row went through and the
 * sixth didn't, and a minute later there was room for three (2026-12-18). The other players wait their turn. Plain requests
 * aren't limited here.
 */
export const CSREP_WINDOWS: WindowLimit = { pages: 5, perMs: 120_000 };

/**
 * When a player's page, opened in a window, is complete enough to read: the scores come first, the anomaly checks in a
 * request of their own. After 5 seconds the scores will do, and after 12 whatever there is. The stats (K/D and the like) come
 * later still and are waited for only when the statistical trust is low, for the colours csrep.gg gives them. A JavaScript
 * expression run in the page (browser-fetch.ts).
 *
 * What stands behind a flag and a FACEIT ban is shown when the count is clicked, so it is clicked here and the dialog read; that
 * and the colours are left in a <meta> for the parser (MORE_NAME). So is the date on a match's page, which is written in the
 * browser's language: it is found by writing the days of the last three years the same way.
 */
export const CSREP_READY = `(() => {
  const leave = (o) => {
    const el = document.querySelector('meta[name="${MORE_NAME}"]') || document.head.appendChild(Object.assign(document.createElement("meta"), { name: "${MORE_NAME}" }));
    el.content = JSON.stringify(o);
  };
  const m = window.scMore || (window.scMore = { found: {}, jobs: null, clicked: 0, page: null });
  const stat = (text) => Number((text.match(/Statistical Trust\\s+(\\d+)/i) || [])[1] || 100);
  /** The labels of the numbers shown in orange or red; null while the numbers aren't there. */
  const coloured = () => {
    const leaves = [...document.querySelectorAll("body *")].filter((e) => !e.children.length && e.textContent.trim());
    const values = ${JSON.stringify(STAT_LABELS)}.flatMap((label) => leaves.flatMap((e, i) => {
      const v = e.textContent.trim() === label && leaves.slice(i + 1, i + 4).find((x) => /^[\\d.,\\s]+$/.test(x.textContent));
      return v ? [[label, getComputedStyle(v).color.match(/[\\d.]+/g).map(Number)]] : [];
    }));
    return values.length ? values.filter(([, c]) => c[0] >= 200 && c[0] - c[2] >= 100).map(([label]) => label) : null;
  };
  /** Clicks the counts and reads what opens in the page's place; true when all is read and the page itself is back for the parser. */
  const behind = (text) => {
    const now = performance.now();
    // The counts, in the page's order: Steam bans, CSRep's flags, FACEIT bans, others.
    const counts = [...document.querySelectorAll("button")].filter((b) => /^\\d+\\s+(Ban|Flag)s?$/.test(b.textContent.trim()));
    if (!m.jobs) {
      m.jobs = counts.length > 2 ? [[1, "flag"], [2, "ban"]].filter(([i]) => !/^0/.test(counts[i].textContent.trim())).map(([i, kind]) => ({ i, kind, since: now })) : [];
      if (m.jobs.length) m.page = document.documentElement.cloneNode(true);
    }
    const job = m.jobs[0];
    if (job) {
      let done = now - job.since > 6000;
      if (job.kind === "flag" && /Overwatch cases/i.test(text)) {
        const link = document.querySelector('a[href*="/overwatch/cases/"]'), guilty = /Convicted cheater/i.test(text);
        if (guilty) { m.found.convicted = true; m.found.caseUrl = link ? link.href : null; }
        else if (now - job.since > 4000) m.found.convicted = false;
        done = done || (guilty && !!link) || m.found.convicted === false;
      } else if (job.kind === "ban") {
        const ban = text.match(/Active FACEIT ban\\s*\\n\\s*([^\\n]+)/i);
        if (ban) { m.found.faceitBan = { reason: ban[1].trim() }; done = true; }
        else if (/Map Performance/i.test(text) && now - job.since > 4000) { m.found.faceitBan = null; done = true; }
      }
      if (done) {
        m.jobs.shift();
        m.clicked = 0;
        if (m.jobs[0]) { m.jobs[0].since = now; if (counts.length < 3) history.back(); }
      } else if (counts.length > 2 && now - m.clicked > 2000) {
        // Before the page's scripts are up a click does nothing: it is repeated.
        m.clicked = now;
        counts[job.i].click();
      }
    }
    if (m.jobs.length && now < 17000) return false;
    if (m.page) { document.replaceChild(m.page, document.documentElement); m.page = null; }
    leave(m.found);
    return true;
  };
  const text = document.body ? document.body.innerText : "";
  const path = typeof location === "undefined" ? "" : location.pathname;
  if (path.startsWith("/overwatch/cases/")) return !!document.querySelector('a[href*="/match/"]') || performance.now() > 12000;
  if (path.startsWith("/match/")) {
    for (let d = 0; /Match details/i.test(text) && d < 1100; d++) {
      const day = new Date(Date.now() - d * 86400000);
      if (["short", "long"].some((month) => text.includes(day.toLocaleDateString(undefined, { day: "numeric", month, year: "numeric" })))) { leave({ playedAt: day.toISOString() }); return true; }
    }
    return performance.now() > 12000;
  }
  if (m.jobs) return behind(text);
  if (/player not found/i.test(text) || performance.now() > 12000) return true;
  if (!/Trust Score/i.test(text)) return false;
  if (stat(text) <= ${STATS_LOW} && !m.found.coloured) m.found.coloured = coloured() || undefined;
  if (performance.now() < 5000 && (!/\\bImpact\\b/i.test(text) || (stat(text) <= ${STATS_LOW} && !m.found.coloured))) return false;
  return behind(text);
})()`;
const CONCURRENCY = 2;
/**
 * csrep.gg shows a player it has hardly met as "Unrated" and puts the score there later (seen 2026-12-21: 100 within half an
 * hour, another still none). The page is asked for this many times in all before no score is taken for its answer.
 */
const MAX_UNRATED = 5;
/** The date of a conviction is a page or two further on: asked for this many times before it is taken for unknown. */
const MAX_DATE_TRIES = 6;
/** Those pages count at most once in this long (ms): a lobby asking every 15 seconds must not use them up at once. */
const COUNT_EVERY_MS = 2 * 60_000;

export class CsrepSite implements PlayerSource<CsrepProfile> {
  /** Switched off in Settings: csrep.gg isn't asked at all. */
  off = false;
  /** How many times in a row a player's page had no score yet, and when it last counted. */
  private readonly unrated = new Map<string, { times: number; at: number }>();
  /** Convicted players whose match's date is still to be read: the page to open next. */
  private readonly undated = new Map<string, { profile: CsrepProfile; url: string; tries: number }>();
  /**
   * Players whose page failed last time. They are asked last: the first player stands for the whole site, and a page that
   * fails for that one player (an error on csrep.gg's side) must not cost everybody else their data, round after round.
   */
  private readonly failedLast = new Set<string>();

  /** `fetchImpl` is the Cloudflare-aware fetch; null (tests that leave CSRep out) means CSRep can't be asked. */
  constructor(private readonly fetchImpl: FetchImpl | null, private readonly o: { delayMs?: number; now?: () => number } = {}) {}

  get enabled(): boolean {
    return !this.off && this.fetchImpl !== null;
  }

  async lookup(steamIds: string[]): Promise<PlayerAnswers<CsrepProfile>> {
    const order = [...steamIds.filter((id) => !this.failedLast.has(id)), ...steamIds.filter((id) => this.failedLast.has(id))];
    return askEach(order, async (id) => {
      const answer = await this.ask(id);
      // "Check" and "busy" are about the site, not the player.
      if (answer.kind === "missed" && answer.reason !== "check" && answer.reason !== "busy") this.failedLast.add(id);
      else this.failedLast.delete(id);
      return answer;
    }, { concurrency: CONCURRENCY, delayMs: this.o.delayMs ?? DELAY_MS, firstAlone: true });
  }

  private async ask(steamId: string): Promise<PlayerAnswer<CsrepProfile>> {
    if (this.off || !this.fetchImpl) return missed("unavailable", "CSRep выключен"); // switched off halfway through a lobby
    if (this.undated.has(steamId)) return this.date(steamId);
    const page = await readSitePage(this.fetchImpl, `${PLAYER_PAGE}/${steamId}`, PAGE_TIMEOUT_MS);
    if (page.kind !== "data") return page;
    const profile = parseCsrepHtml(page.data, steamId);
    if (profile?.convicted && profile.caseUrl) {
      this.undated.set(steamId, { profile, url: profile.caseUrl, tries: 0 });
      return this.date(steamId);
    }
    if (profile) return this.awaitsScore(steamId, profile) ? { kind: "data", data: profile, unfinished: true } : { kind: "data", data: profile };
    return /player not found/i.test(page.data) ? NOTHING : missed("broken", "страница игрока не прочиталась");
  }

  /** Goes from the Overwatch case to its match for the date. The player is shown meanwhile, and asked for again until it is known. */
  private async date(steamId: string): Promise<PlayerAnswer<CsrepProfile>> {
    const u = this.undated.get(steamId)!;
    u.tries++;
    for (let step = 0; step < 2; step++) {
      const page = await readSitePage(this.fetchImpl!, u.url, PAGE_TIMEOUT_MS);
      if (page.kind !== "data") break;
      const at = playedAt(page.data), next = matchLink(page.data);
      if (at) {
        this.undated.delete(steamId);
        return { kind: "data", data: { ...u.profile, convicted: { at } } };
      }
      if (!next || next === u.url) break;
      u.url = next;
    }
    if (u.tries < MAX_DATE_TRIES) return { kind: "data", data: u.profile, unfinished: true };
    this.undated.delete(steamId);
    return { kind: "data", data: u.profile };
  }

  /** Counts a page without a score; false once there is one, or there have been enough of them. */
  private awaitsScore(steamId: string, profile: CsrepProfile): boolean {
    if (profile.trustScore !== null) {
      this.unrated.delete(steamId);
      return false;
    }
    const now = (this.o.now ?? Date.now)(), last = this.unrated.get(steamId);
    const next = !last ? { times: 1, at: now } : now - last.at >= COUNT_EVERY_MS ? { times: last.times + 1, at: now } : last;
    this.unrated.set(steamId, next);
    return next.times < MAX_UNRATED;
  }
}

/** Converts a parsed CSRep profile into the slim UI summary stored on a LobbyRow. */
export function toCsrepSummary(p: CsrepProfile): CsrepSummary {
  return {
    anomalies: p.anomalies ?? [],
    trustScore: p.trustScore,
    bansCount: p.bansCount,
    flagsCount: p.flagsCount,
    cs2Hours: p.cs2Hours,
    inventoryUsd: p.inventoryUsd,
    statisticalTrust: p.statisticalTrust,
    accountFlagsScore: p.accountFlagsScore,
    anomaliesScore: p.anomaliesScore,
    accountBonusPct: p.accountBonusPct,
    reactionMs: p.reactionMs,
    preaim: p.preaim,
    aimAccuracy: p.aimAccuracy,
    headAccuracy: p.headAccuracy,
    kdRatio: p.kdRatio,
    adr: p.adr,
    hltvRating: p.hltvRating,
    kastPct: p.kastPct,
    wallbangKillPct: p.wallbangKillPct,
    smokeKillPct: p.smokeKillPct,
    ...(p.convicted !== undefined && { convicted: p.convicted }),
    ...(p.faceitBan !== undefined && { faceitBan: p.faceitBan }),
    ...(p.coloured && { coloured: p.coloured }),
  };
}
