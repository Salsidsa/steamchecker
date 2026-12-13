// CSRep.GG's player pages, https://csrep.gg/player/<steamId>, read through browser-fetch.ts: Electron's own Chromium
// session, which keeps the cf_clearance cookie the person earned by passing Cloudflare's check once. When the page is
// still the challenge, the batch stops with "cloudflare-blocked" and the app asks the person to pass the check.

import type { CsrepSummary } from "../shared/types";
import { isChallengeResponse } from "./cloudflare";
import { CsrepError } from "./csrep-error";
import { parseCsrepHtml, type CsrepProfile } from "./csrep-parse";

export type { CsrepProfile } from "./csrep-parse";

export const CSREP_PLAYER_ORIGIN = "https://csrep.gg/player";
/** One page, with room for a hidden window to pass Cloudflare's check first (browser-fetch.ts). */
const PAGE_TIMEOUT_MS = 45_000;
export const CSREP_SCRAPE_DELAY_MS = 1000;
const CSREP_CONCURRENCY = 2;

export { CsrepError, type CsrepErrorKind } from "./csrep-error";

export type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const STEAM64_RE = /^\d{17}$/;

/** Reads players' csrep.gg pages through the Cloudflare-aware fetch. */
export class CsrepScraper {
  /** Switched off in Settings: csrep.gg isn't asked at all. */
  public off = false;

  /** `fetchImpl` is the Cloudflare-aware fetch; null (tests that leave CSRep out) means CSRep can't be asked. */
  constructor(
    private readonly fetchImpl: FetchImpl | null,
    private readonly playerOrigin: string = CSREP_PLAYER_ORIGIN,
  ) {}

  /** Whether csrep.gg is asked at all. */
  get enabled(): boolean {
    return !this.off && this.fetchImpl !== null;
  }

  /** One player's page; null when csrep.gg has no such player. Throws cloudflare-blocked on the challenge. */
  async fetchPlayer(steamId: string): Promise<CsrepProfile | null> {
    if (!this.enabled || !this.fetchImpl || !STEAM64_RE.test(steamId)) return null;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.playerOrigin}/${steamId}`, {
        headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
        signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      });
    } catch (e) {
      throw new CsrepError("network", `CSRep request failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (res.status === 404) return null;
    if (res.status === 429) throw new CsrepError("rate-limit", "CSRep rate limit reached (429).", 429);
    const body = await res.text().catch(() => "");
    if (isChallengeResponse(res.status, res.headers.get("cf-mitigated"), body))
      throw new CsrepError("cloudflare-blocked", "csrep.gg просит пройти проверку Cloudflare.", res.status);
    if (!res.ok) throw new CsrepError("http", `CSRep returned HTTP ${res.status}.`, res.status);
    return parseCsrepHtml(body, steamId);
  }

  /**
   * A lobby's players: the first one alone (it may bring up Cloudflare's check), then the rest at low concurrency with
   * `delayMs` between pages. Cloudflare's check stops the batch; the players read before it come with the error.
   */
  async fetchPlayers(steamIds: string[], delayMs = CSREP_SCRAPE_DELAY_MS): Promise<Map<string, CsrepProfile>> {
    const out = new Map<string, CsrepProfile>();
    if (!this.enabled) return out;
    const valid = Array.from(new Set(steamIds.filter((id) => STEAM64_RE.test(id))));
    if (valid.length === 0) return out;

    const first = valid[0];
    const firstProfile = await this.fetchPlayer(first).catch((e: unknown) => {
      throw e instanceof CsrepError ? new CsrepError(e.kind, e.message, e.status, out) : e;
    });
    if (firstProfile) out.set(first, firstProfile);

    const rest = valid.slice(1);
    if (rest.length === 0) return out;

    let cursor = 0;
    let stopped: CsrepError | null = null;
    const workerCount = Math.min(CSREP_CONCURRENCY, rest.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < rest.length && !stopped) {
        const sid = rest[cursor++];
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        try {
          const p = await this.fetchPlayer(sid);
          if (p) out.set(sid, p);
        } catch (e) {
          // One player's failure costs only that player; Cloudflare's check blocks every player, so it stops the batch.
          if (e instanceof CsrepError && e.kind === "cloudflare-blocked") stopped ??= e;
        }
      }
    });
    await Promise.all(workers);
    if (stopped) {
      const e: CsrepError = stopped;
      throw new CsrepError(e.kind, e.message, e.status, out);
    }
    return out;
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
