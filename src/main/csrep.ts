// CSRep.GG web scraper for https://csrep.gg/player/<steamId>.
//
// Direct mode (the app's default): the page is fetched through browser-fetch.ts, Electron's own Chromium session,
// which keeps the cf_clearance cookie the person earned by passing Cloudflare's check once. When the page is still the
// challenge, the batch stops with "cloudflare-blocked" and the app asks the person to pass the check.
//
// FlareSolverr mode (optional, when a proxy URL is configured): caches cf_clearance + User-Agent from FlareSolverr so
// subsequent player pages can be fetched directly until the clearance expires or is re-challenged.

import type { CsrepSummary } from "../shared/types";
import { isChallengeResponse } from "./cloudflare";
import { fetchCsrepApi } from "./csrep-api";
import { CsrepError } from "./csrep-error";
import { parseCsrepHtml, type CsrepProfile } from "./csrep-parse";

export type { CsrepProfile } from "./csrep-parse";

export const CSREP_PLAYER_ORIGIN = "https://csrep.gg/player";
const CLEARANCE_TTL_MS = 25 * 60_000;
const FLARESOLVERR_TIMEOUT_MS = 35_000;
const DIRECT_TIMEOUT_MS = 15_000;
export const CSREP_SCRAPE_DELAY_MS = 1000;
const CSREP_CONCURRENCY = 2;

export { CsrepError, type CsrepErrorKind } from "./csrep-error";

export type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface CachedClearance {
  cookieHeader: string;
  userAgent: string;
  obtainedAt: number;
}

interface FlareSolverrCookie {
  name?: string;
  value?: string;
}

interface FlareSolverrResponse {
  status?: string;
  message?: string;
  solution?: {
    url?: string;
    status?: number;
    response?: string;
    cookies?: FlareSolverrCookie[];
    userAgent?: string;
  };
}

const STEAM64_RE = /^\d{17}$/;

/** Normalizes a FlareSolverr base URL (e.g. "http://localhost:8191" -> "http://localhost:8191/v1"); null if invalid. */
export function normalizeFlaresolverrUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = cleanPath.endsWith("/v1") ? cleanPath : `${cleanPath}/v1`;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function isCloudflareChallenge(res: Response, bodyText: string): boolean {
  if (res.headers.get("cf-mitigated") === "challenge") return true;
  return bodyText.includes("challenges.cloudflare.com") || bodyText.includes("_cf_chl_opt");
}

/** Scrapes https://csrep.gg/player/<steamId> using a FlareSolverr proxy and cached cf_clearance cookies. */
export class CsrepScraper {
  private clearance: CachedClearance | null = null;
  public flaresolverrUrl: string | null;

  /** Fetch player pages straight through `fetchImpl` (a Cloudflare-aware session) when there is no FlareSolverr. */
  public direct: boolean;
  /** The person's CSRep API key: with it, the whole lobby is one request to csrep.gg's API (csrep-api.ts). */
  public apiKey: string | null;
  /** Switched off in Settings: CSRep is asked by no route at all (API, FlareSolverr or pages). */
  public off = false;

  constructor(
    flaresolverrUrl: string | null = null,
    private readonly fetchImpl: FetchImpl = globalThis.fetch,
    private readonly playerOrigin: string = CSREP_PLAYER_ORIGIN,
    options: { direct?: boolean; apiKey?: string | null } = {},
  ) {
    this.flaresolverrUrl = flaresolverrUrl ? normalizeFlaresolverrUrl(flaresolverrUrl) : null;
    this.direct = options.direct ?? false;
    this.apiKey = options.apiKey?.trim() || null;
  }

  /** Whether CSRep can be asked at all: its API (with a key), FlareSolverr, or the pages directly. */
  get enabled(): boolean {
    return !this.off && (!!this.apiKey || !!this.flaresolverrUrl || this.direct);
  }

  /** Direct mode: one player page through the Cloudflare-aware fetch. Throws cloudflare-blocked on the challenge. */
  private async fetchViaSession(steamId: string): Promise<CsrepProfile | null> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.playerOrigin}/${steamId}`, {
        headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
        signal: AbortSignal.timeout(DIRECT_TIMEOUT_MS + 30_000), // room for a hidden window to pass the challenge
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

  /** Clears cached cf_clearance cookies (e.g. when the proxy URL changes). */
  resetClearance(): void {
    this.clearance = null;
  }

  private activeClearance(): CachedClearance | null {
    if (!this.clearance) return null;
    if (Date.now() - this.clearance.obtainedAt > CLEARANCE_TTL_MS) {
      this.clearance = null;
      return null;
    }
    return this.clearance;
  }

  private async fetchDirect(steamId: string, c: CachedClearance): Promise<{ profile: CsrepProfile | null; challenged: boolean }> {
    const url = `${this.playerOrigin}/${steamId}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: {
          Cookie: c.cookieHeader,
          "User-Agent": c.userAgent,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(DIRECT_TIMEOUT_MS),
      });
    } catch (e) {
      throw new CsrepError("network", `CSRep request failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    if (res.status === 404) return { profile: null, challenged: false };
    if (res.status === 429) throw new CsrepError("rate-limit", "CSRep rate limit reached (429).", 429);

    const body = await res.text().catch(() => "");
    if (res.status === 403 || isCloudflareChallenge(res, body)) {
      this.clearance = null;
      return { profile: null, challenged: true };
    }
    if (!res.ok) throw new CsrepError("http", `CSRep returned HTTP ${res.status}.`, res.status);
    return { profile: parseCsrepHtml(body, steamId), challenged: false };
  }

  private async fetchViaFlaresolverr(steamId: string): Promise<CsrepProfile | null> {
    if (!this.flaresolverrUrl) return null;
    const targetUrl = `${this.playerOrigin}/${steamId}`;
    let res: Response;
    try {
      res = await this.fetchImpl(this.flaresolverrUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cmd: "request.get",
          url: targetUrl,
          maxTimeout: 30_000,
        }),
        signal: AbortSignal.timeout(FLARESOLVERR_TIMEOUT_MS),
      });
    } catch (e) {
      throw new CsrepError(
        "proxy-unreachable",
        `Could not reach FlareSolverr: ${e instanceof Error ? e.message : String(e)}`,
      );
    }

    if (!res.ok) {
      throw new CsrepError("proxy-unreachable", `FlareSolverr returned HTTP ${res.status}.`, res.status);
    }

    const data = (await res.json()) as FlareSolverrResponse;
    if (data.status !== "ok" || !data.solution) {
      throw new CsrepError("cloudflare-blocked", data.message || "FlareSolverr failed to solve challenge.");
    }

    const cookies = (data.solution.cookies ?? [])
      .filter((c): c is { name: string; value: string } => !!c.name && typeof c.value === "string")
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
    if (cookies && data.solution.userAgent) {
      this.clearance = {
        cookieHeader: cookies,
        userAgent: data.solution.userAgent,
        obtainedAt: Date.now(),
      };
    }

    if (data.solution.status === 404) return null;
    if (data.solution.status === 429) throw new CsrepError("rate-limit", "CSRep rate limit reached (429).", 429);
    return parseCsrepHtml(data.solution.response ?? "", steamId);
  }

  /** Fetches and parses a single player page, reusing cached cf_clearance when valid. */
  async fetchPlayer(steamId: string): Promise<CsrepProfile | null> {
    if (this.off || !STEAM64_RE.test(steamId)) return null;
    if (this.apiKey) return (await fetchCsrepApi([steamId], this.apiKey, this.fetchImpl)).get(steamId) ?? null;
    if (!this.flaresolverrUrl) return this.direct ? this.fetchViaSession(steamId) : null;
    const cached = this.activeClearance();
    if (cached) {
      const direct = await this.fetchDirect(steamId, cached);
      if (!direct.challenged) return direct.profile;
    }
    return this.fetchViaFlaresolverr(steamId);
  }

  /**
   * Scrapes a lobby batch of Steam64 IDs. Warms up cf_clearance on the first ID if needed,
   * then fetches the rest at low concurrency with `delayMs` pacing.
   */
  async fetchPlayers(steamIds: string[], delayMs = CSREP_SCRAPE_DELAY_MS): Promise<Map<string, CsrepProfile>> {
    const out = new Map<string, CsrepProfile>();
    if (!this.enabled) return out;
    if (this.apiKey) return fetchCsrepApi(steamIds, this.apiKey, this.fetchImpl);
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
          // One player's failure costs only that player; a problem that blocks every player stops the batch, and
          // the players read before it are still handed back (on the error).
          if (e instanceof CsrepError && (e.kind === "proxy-unreachable" || e.kind === "cloudflare-blocked")) stopped ??= e;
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
