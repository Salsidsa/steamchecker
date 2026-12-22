// CSRep.GG's player pages, https://csrep.gg/player/<steamId>, read through browser-fetch.ts: Electron's own Chromium
// session, which keeps the cf_clearance cookie the person earned by passing Cloudflare's check once.

import type { CsrepSummary } from "../shared/types";
import type { FetchImpl, WindowLimit } from "./cloudflare";
import { parseCsrepHtml, type CsrepProfile } from "./csrep-parse";
import { askEach, missed, NOTHING, type PlayerAnswer, type PlayerAnswers, type PlayerSource } from "./player-source";
import { readSitePage } from "./site-page";

export type { CsrepProfile } from "./csrep-parse";

const PLAYER_PAGE = "https://csrep.gg/player";
/** One page, with room for a hidden window to pass Cloudflare's check first (browser-fetch.ts). */
const PAGE_TIMEOUT_MS = 45_000;
const DELAY_MS = 1000;
/**
 * The pages csrep.gg lets one visitor open in a window before it says "too many requests": five in a row went through and the
 * sixth didn't, and a minute later there was room for three (2026-12-18). The other players wait their turn. Plain requests
 * aren't limited here.
 */
export const CSREP_WINDOWS: WindowLimit = { pages: 5, perMs: 120_000 };

/**
 * When a player's page, opened in a window, is complete enough to read: the scores come first, the anomaly checks in a
 * request of their own. After 5 seconds the scores will do, and after 12 whatever there is. The stats (K/D and the like) come
 * later still and aren't waited for: csst.at has them. A JavaScript expression run in the page (browser-fetch.ts).
 */
export const CSREP_READY = `(() => {
  const text = document.body ? document.body.innerText : "";
  if (/player not found/i.test(text) || performance.now() > 12000) return true;
  if (!/Trust Score/i.test(text)) return false;
  return performance.now() > 5000 || /\\bImpact\\b/i.test(text);
})()`;
const CONCURRENCY = 2;
/**
 * csrep.gg shows a player it has hardly met as "Unrated" and puts the score there later (seen 2026-12-21: 100 within half an
 * hour, another still none). The page is asked for this many times in all before no score is taken for its answer.
 */
const MAX_UNRATED = 5;
/** Those pages count at most once in this long (ms): a lobby asking every 15 seconds must not use them up at once. */
const COUNT_EVERY_MS = 2 * 60_000;

export class CsrepSite implements PlayerSource<CsrepProfile> {
  /** Switched off in Settings: csrep.gg isn't asked at all. */
  off = false;
  /** How many times in a row a player's page had no score yet, and when it last counted. */
  private readonly unrated = new Map<string, { times: number; at: number }>();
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
    const page = await readSitePage(this.fetchImpl, `${PLAYER_PAGE}/${steamId}`, PAGE_TIMEOUT_MS);
    if (page.kind !== "data") return page;
    const profile = parseCsrepHtml(page.data, steamId);
    if (profile) return this.awaitsScore(steamId, profile) ? { kind: "data", data: profile, unfinished: true } : { kind: "data", data: profile };
    return /player not found/i.test(page.data) ? NOTHING : missed("broken", "страница игрока не прочиталась");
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
  };
}
