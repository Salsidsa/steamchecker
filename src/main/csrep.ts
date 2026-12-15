// CSRep.GG's player pages, https://csrep.gg/player/<steamId>, read through browser-fetch.ts: Electron's own Chromium
// session, which keeps the cf_clearance cookie the person earned by passing Cloudflare's check once.

import type { CsrepSummary } from "../shared/types";
import type { FetchImpl } from "./cloudflare";
import { parseCsrepHtml, type CsrepProfile } from "./csrep-parse";
import { askEach, missed, NOTHING, type PlayerAnswer, type PlayerAnswers, type PlayerSource } from "./player-source";
import { readSitePage } from "./site-page";

export type { CsrepProfile } from "./csrep-parse";

const PLAYER_PAGE = "https://csrep.gg/player";
/** One page, with room for a hidden window to pass Cloudflare's check first (browser-fetch.ts). */
const PAGE_TIMEOUT_MS = 45_000;
const DELAY_MS = 1000;
const CONCURRENCY = 2;

export class CsrepSite implements PlayerSource<CsrepProfile> {
  /** Switched off in Settings: csrep.gg isn't asked at all. */
  off = false;

  /** `fetchImpl` is the Cloudflare-aware fetch; null (tests that leave CSRep out) means CSRep can't be asked. */
  constructor(private readonly fetchImpl: FetchImpl | null, private readonly o: { delayMs?: number } = {}) {}

  get enabled(): boolean {
    return !this.off && this.fetchImpl !== null;
  }

  async lookup(steamIds: string[]): Promise<PlayerAnswers<CsrepProfile>> {
    return askEach(steamIds, (id) => this.ask(id), { concurrency: CONCURRENCY, delayMs: this.o.delayMs ?? DELAY_MS, firstAlone: true });
  }

  private async ask(steamId: string): Promise<PlayerAnswer<CsrepProfile>> {
    if (this.off || !this.fetchImpl) return missed("unavailable", "CSRep выключен"); // switched off halfway through a lobby
    const page = await readSitePage(this.fetchImpl, `${PLAYER_PAGE}/${steamId}`, PAGE_TIMEOUT_MS);
    if (page.kind !== "data") return page;
    const profile = parseCsrepHtml(page.data, steamId);
    return profile ? { kind: "data", data: profile } : NOTHING;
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
