// One lookup of a lobby's players across every source: Leetify (optional), csst.at (once for everybody, also Leetify's
// fallback), CSRep.GG and FACEIT. Answers that are settled early go out through onEarly, and the sites' later answers are
// folded into them as they arrive. What happened to each site is reported to the controller through `report`.

import type { CsstSummary, FaceitRankInfo } from "../shared/types";
import { CsrepError, type CsrepProfile, type CsrepScraper } from "./csrep";
import { enrichAnswerWithCsrep, enrichAnswerWithCsst, enrichAnswerWithFaceit } from "./enrich";
import { FaceitError, type FaceitClient } from "./faceit";
import { LeetifyError, lookupLobby, type DataSource, type LeetifyClient, type LookupOptions } from "./leetify";
import type { HeroScrape } from "./leetify-hero";
import { LookupBlocked, type LobbyAnswer } from "./lobby";

/** A player whose CSRep or csst.at data couldn't be read is asked again after this long (ms). */
export const ENRICHMENT_RECHECK_MS = 3 * 60_000;

export type SiteReport =
  | { site: "csrep"; kind: "ok" }
  | { site: "csrep"; kind: "blocked" } // Cloudflare's check wants the person
  | { site: "csrep"; kind: "error"; notice: string | null }
  | { site: "faceit"; kind: "ok" }
  | { site: "faceit"; kind: "error"; notice: string | null };

export interface LobbyLookupDeps {
  leetify: LeetifyClient;
  csrep: CsrepScraper;
  faceit: FaceitClient;
  /** A stand-in for Leetify's csst.at fallback (tests). */
  scrape?: LookupOptions["scrape"];
  /** csst.at for every player; its Leetify numbers are also the fallback, so csst.at is asked once per player. */
  csst?: (steamIds: string[]) => Promise<HeroScrape>;
  leetifyConcurrency?: number;
  /** Leave Leetify out: it wants a key and there is none. */
  skipLeetify: boolean;
  onKeyRequired: () => void;
  onSource: (steamId: string, source: DataSource | null) => void;
  onLeetifyReach: (ok: boolean) => void;
  report: (r: SiteReport) => void;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * CSRep's answers for these players, and whether CSRep stopped before answering for all of them (its players without an
 * answer are then asked again soon). `map` is null when nothing could be read at all.
 */
async function fetchCsrep(d: LobbyLookupDeps, steamIds: string[]): Promise<{ map: Map<string, CsrepProfile> | null; cut: boolean }> {
  if (!d.csrep.enabled) return { map: new Map(), cut: false };
  try {
    const map = await d.csrep.fetchPlayers(steamIds);
    d.report({ site: "csrep", kind: "ok" });
    return { map, cut: false };
  } catch (e) {
    // The players read before the problem keep their data (a challenge halfway through the lobby).
    const partial = e instanceof CsrepError && e.partial?.size ? e.partial : null;
    if (e instanceof CsrepError && e.kind === "cloudflare-blocked" && !d.csrep.flaresolverrUrl && !d.csrep.apiKey) {
      d.report({ site: "csrep", kind: "blocked" });
      return { map: partial, cut: true };
    }
    const shown = e instanceof CsrepError && (e.kind === "proxy-unreachable" || e.kind === "cloudflare-blocked" || e.kind === "invalid-key");
    d.report({ site: "csrep", kind: "error", notice: shown ? message(e) : null });
    return { map: partial, cut: true };
  }
}

/** csst.at for every player; null without it or when it failed. */
async function fetchCsst(d: LobbyLookupDeps, steamIds: string[]): Promise<HeroScrape | null> {
  if (!d.csst || steamIds.length === 0) return null;
  try {
    return await d.csst(steamIds);
  } catch {
    return null;
  }
}

async function fetchFaceit(d: LobbyLookupDeps, steamIds: string[]): Promise<Map<string, FaceitRankInfo>> {
  if (!d.faceit.apiKey?.trim() || steamIds.length === 0) return new Map();
  try {
    const map = await d.faceit.fetchPlayers(steamIds);
    d.report({ site: "faceit", kind: "ok" });
    return map;
  } catch (e) {
    const shown = e instanceof FaceitError && (e.status === 401 || e.status === 403);
    d.report({ site: "faceit", kind: "error", notice: shown ? message(e) : null });
    return new Map();
  }
}

/** Leetify's fallback, served from the one csst.at answer for the whole lobby. */
function fallbackFrom(csstPromise: Promise<HeroScrape | null>): NonNullable<LookupOptions["scrape"]> {
  return async (ids) => {
    const r = await csstPromise;
    if (!r) return { profiles: new Map(), status: { state: "unavailable", problem: "site-unreachable", reason: "csst.at didn't answer", detail: null } };
    const wanted = new Set(ids);
    const profiles = new Map([...r.profiles].filter(([id]) => wanted.has(id)));
    const failed = r.failed ? new Map([...r.failed].filter(([id]) => wanted.has(id))) : undefined;
    return { ...r, profiles, failed: failed?.size ? failed : undefined };
  };
}

export async function lookupLobbyPlayers(
  d: LobbyLookupDeps,
  steamIds: string[],
  onEarly?: (answers: LobbyAnswer[]) => void,
): Promise<LobbyAnswer[]> {
  let csrepMap: Map<string, CsrepProfile> | null = new Map();
  /** CSRep stopped before answering for everybody: whoever it has nothing for is asked again soon. */
  let csrepCut = false;
  let faceitMap: Map<string, FaceitRankInfo> = new Map();
  let csstMap: Map<string, CsstSummary> | null = new Map();
  let earlyAnswers: LobbyAnswer[] | null = null;
  let lobbyDone = false;
  let faceitPromise: Promise<Map<string, FaceitRankInfo>> | null = null;

  /** CSRep, FACEIT and csst.at fill in what they know; a player either site couldn't be read for is asked again soon. */
  const applyEnrichment = (list: LobbyAnswer[]): LobbyAnswer[] =>
    list.map((a) => {
      if (!a.steamId) return a;
      let next = csrepMap?.size ? enrichAnswerWithCsrep(a, csrepMap.get(a.steamId)) : a;
      if (faceitMap.size > 0) next = enrichAnswerWithFaceit(next, faceitMap.get(a.steamId));
      if (csstMap?.size) next = enrichAnswerWithCsst(next, csstMap.get(a.steamId));
      const csrepMissed = d.csrep.enabled && csrepCut && !csrepMap?.has(a.steamId);
      const missed = csrepMissed || (csstMap === null && !!d.csst);
      return missed && !next.transient
        ? { ...next, recheckAfterMs: Math.min(next.recheckAfterMs ?? ENRICHMENT_RECHECK_MS, ENRICHMENT_RECHECK_MS) }
        : next;
    });
  const reEmit = () => {
    if (!lobbyDone && earlyAnswers && onEarly) onEarly(applyEnrichment(earlyAnswers));
  };

  const startFaceit = (answers: LobbyAnswer[]) => {
    if (faceitPromise) return faceitPromise;
    // FACEIT's own API only for players neither Leetify nor csst.at had a FACEIT level for.
    const missing = steamIds.filter((id) => {
      const ans = answers.find((a) => a.steamId === id);
      return !ans || (ans.detail?.metrics.faceit == null && csstMap?.get(id)?.faceitLevel == null);
    });
    faceitPromise = fetchFaceit(d, missing).then((m) => {
      faceitMap = m;
      if (m.size > 0) reEmit();
      return m;
    });
    return faceitPromise;
  };

  const csrepPromise = fetchCsrep(d, steamIds).then((r) => {
    csrepMap = r.map;
    csrepCut = r.cut;
    if (r.map?.size) reEmit();
  });
  const csstPromise = fetchCsst(d, steamIds).then((r) => {
    csstMap = r ? (r.summaries ?? new Map()) : d.csst ? null : new Map();
    if (csstMap?.size) reEmit();
    return r;
  });

  try {
    const [rawAnswers] = await Promise.all([
      lookupLobby(d.leetify, steamIds, {
        concurrency: d.leetifyConcurrency,
        scrape: d.scrape ?? (d.csst ? fallbackFrom(csstPromise) : undefined),
        skipLeetify: d.skipLeetify,
        onKeyRequired: d.onKeyRequired,
        onEarly: onEarly
          ? (answers) => {
            earlyAnswers = answers;
            void startFaceit(answers);
            onEarly(applyEnrichment(answers));
          }
          : undefined,
        onSource: d.onSource,
        onReach: d.onLeetifyReach,
      }),
      csrepPromise,
      csstPromise,
    ]);
    lobbyDone = true;
    await startFaceit(rawAnswers);
    return applyEnrichment(rawAnswers);
  } catch (e) {
    // A rejected key fails the same way every time: tell the lobby, which then waits for a new key (or a new match).
    if (e instanceof LeetifyError && e.kind === "invalid-key") throw new LookupBlocked(message(e));
    throw new Error(message(e));
  }
}
