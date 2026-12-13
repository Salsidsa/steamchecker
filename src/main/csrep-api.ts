// CSRep.GG's official API (https://csrep.gg/docs/api-reference): GET /api/players?ids=<id,id,...> with the person's key
// in X-API-Key, one request for the whole lobby. The key is requested on csrep.gg (Docs / API -> API Request Form,
// signed in with Steam). This is the way to CSRep's data that doesn't depend on passing Cloudflare's browser check.

import { isChallengeResponse, type FetchImpl } from "./cloudflare";
import { CsrepError } from "./csrep-error";
import type { CsrepProfile } from "./csrep-parse";

export const CSREP_API_BASE = "https://csrep.gg/api";
/** Where the person asks CSRep for an API key. */
export const CSREP_API_KEY_PAGE = "https://csrep.gg/docs/api-request";
const TIMEOUT_MS = 20_000;
const STEAM64_RE = /^\d{17}$/;

/** A player as the API sends them (only the fields the app reads; every one may be missing). */
export interface CsrepApiPlayer {
  id: string;
  name?: string | null;
  steam_level?: number | null;
  steam_created_at?: string | null;
  cs2_hours?: number | null;
  inventory_value?: number | null;
  faceit_url?: string | null;
  reputation?: Record<string, unknown> | null;
  autoflag?: { id?: string | null } | null;
  bans?: { source?: string | null; type?: string | null; reason?: string | null; starts_at?: string | null }[] | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * The trust score (0-100) from the API's reputation object. The documentation doesn't spell its fields out, so the
 * names the website uses are tried; a 0-1 value is taken as a fraction.
 */
function trustFrom(rep: Record<string, unknown> | null | undefined): number | null {
  if (!rep) return null;
  const raw = num(rep.trust_score) ?? num(rep.trustScore) ?? num(rep.trust) ?? num(rep.score);
  if (raw === null) return null;
  // Only a value strictly between 0 and 1 is a fraction: 0 and 1 are scores out of 100 like any other.
  return Math.round(raw > 0 && raw < 1 ? raw * 100 : raw);
}

/** The API's player as the profile the rest of the app knows from csrep.gg's page. */
export function profileFromApi(p: CsrepApiPlayer): CsrepProfile {
  return {
    steamId: p.id,
    trustScore: trustFrom(p.reputation),
    bansCount: Array.isArray(p.bans) ? p.bans.filter(Boolean).length : 0,
    flagsCount: p.autoflag?.id ? 1 : 0,
    cs2Hours: num(p.cs2_hours),
    inventoryUsd: num(p.inventory_value),
    reactionMs: null,
    preaim: null,
    aimAccuracy: null,
    headAccuracy: null,
    statisticalTrust: null,
    accountFlagsScore: null,
    anomaliesScore: null,
    accountBonusPct: null,
    kdRatio: null,
    adr: null,
    hltvRating: null,
    kastPct: null,
    wallbangKillPct: null,
    smokeKillPct: null,
  };
}

/** All the players in one request; throws CsrepError for a refused key, Cloudflare, a rate limit or a failure. */
export async function fetchCsrepApi(steamIds: string[], apiKey: string, fetchImpl: FetchImpl): Promise<Map<string, CsrepProfile>> {
  const out = new Map<string, CsrepProfile>();
  const ids = [...new Set(steamIds.filter((id) => STEAM64_RE.test(id)))];
  if (ids.length === 0) return out;
  let res: Response;
  try {
    res = await fetchImpl(`${CSREP_API_BASE}/players?ids=${encodeURIComponent(ids.join(","))}`, {
      headers: { "X-API-Key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new CsrepError("network", `CSRep API request failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (isChallengeResponse(res.status, res.headers.get("cf-mitigated"), body) || (res.headers.get("content-type") ?? "").includes("text/html"))
      throw new CsrepError("cloudflare-blocked", "API csrep.gg закрыт проверкой Cloudflare.", res.status);
    if (res.status === 401 || res.status === 403) throw new CsrepError("invalid-key", "CSRep не принял ключ API.", res.status);
    if (res.status === 429) throw new CsrepError("rate-limit", "Достигнут лимит запросов к API CSRep (429).", 429);
    throw new CsrepError("http", `API CSRep ответил HTTP ${res.status}.`, res.status);
  }
  const data = (await res.json().catch(() => null)) as { result?: CsrepApiPlayer[] | null } | null;
  for (const p of data?.result ?? []) {
    if (p && typeof p.id === "string" && STEAM64_RE.test(p.id)) out.set(p.id, profileFromApi(p));
  }
  return out;
}
