// Client for Leetify's Public CS API (https://api-public-docs.cs-prod.leetify.com/). Runs in the main
// process, so the API key never reaches a web page and no CORS setup is needed.
//
// One request per player (GET /v3/profile has no batch form), so a lobby lookup is up to 10 requests.
// Leetify's public API only answers for players with a (public) Leetify profile.

import type { EvidenceClass } from "../shared/types";
import { assessProfile } from "./assess";
import type { LobbyAnswer } from "./lobby";
import { assessReputation, toEvidenceClass, toPlayerReputation, type Reputation } from "./reputation";
import { debug } from "./logger";
import type { PlayerAnswers } from "./player-source";

export const LEETIFY_BASE = "https://api-public.cs-prod.leetify.com";

/**
 * The fields of a /v3/profile response that the app reads. Everything is optional: the API's shape isn't ours.
 * The aggregates (ranks, rating, stats, bans) are always sent, private profiles included, and their units are
 * checked against real responses: the ratings have none, percentages are 0-100, preaim is degrees, reaction time
 * is milliseconds, winrate is a fraction. `recent_matches` (up to 100 per-match entries) comes only with a public
 * profile, and its field names and units are NOT verified against live responses (they come from a third-party
 * client), so main/matches.ts reads them defensively and everything that uses them has a fallback without.
 */
export interface LeetifyRecentMatch {
  finished_at?: string | null;
  map_name?: string | null;
  data_source?: string | null;
  outcome?: string | null;
  /** The player's Leetify rating in that match. */
  leetify_rating?: number | null;
  preaim?: number | null;
  reaction_time_ms?: number | null;
  accuracy_enemy_spotted?: number | null;
  accuracy_head?: number | null;
  spray_accuracy?: number | null;
}

export interface LeetifyBan {
  platform?: string | null;
  platform_nickname?: string | null;
  banned_since?: string | null;
}

export interface LeetifyStats {
  accuracy_enemy_spotted?: number | null;
  /** The share of SHOTS that hit the head (percent). Not the share of kills that were headshots: see below. */
  accuracy_head?: number | null;
  /**
   * The share of KILLS that were headshots (percent), csst.at's "HS kills". Not part of the Leetify API: only the
   * csst.at fallback fills it. A different metric from accuracy_head, with other values and other tiers, so the two
   * are never stored in each other's field.
   */
  headshot_kill_percentage?: number | null;
  counter_strafing_good_shots_ratio?: number | null;
  ct_opening_aggression_success_rate?: number | null;
  ct_opening_duel_success_percentage?: number | null;
  t_opening_aggression_success_rate?: number | null;
  t_opening_duel_success_percentage?: number | null;
  flashbang_hit_foe_avg_duration?: number | null;
  flashbang_hit_foe_per_flashbang?: number | null;
  flashbang_hit_friend_per_flashbang?: number | null;
  flashbang_leading_to_kill?: number | null;
  flashbang_thrown?: number | null;
  he_foes_damage_avg?: number | null;
  he_friends_damage_avg?: number | null;
  preaim?: number | null;
  reaction_time_ms?: number | null;
  spray_accuracy?: number | null;
  traded_deaths_success_percentage?: number | null;
  trade_kill_opportunities_per_round?: number | null;
  trade_kills_success_percentage?: number | null;
  utility_on_death_avg?: number | null;
}

export interface LeetifyProfile {
  steam64_id?: string;
  name?: string | null;
  /** "public" or "private". A private profile still carries the aggregate ratings and stats below. */
  privacy_mode?: string | null;
  /** Set when the profile was scraped from csst.at instead of coming from Leetify's API. csst.at shows at most the last 30 matches. */
  source?: "csst.at" | null;
  total_matches?: number | null;
  winrate?: number | null;
  first_match_date?: string | null;
  bans?: LeetifyBan[] | null;
  ranks?: { leetify?: number | null; premier?: number | null; faceit?: number | null; faceit_elo?: number | null } | null;
  rating?: {
    aim?: number | null; positioning?: number | null; utility?: number | null;
    clutch?: number | null; opening?: number | null; ct_leetify?: number | null; t_leetify?: number | null;
  } | null;
  stats?: LeetifyStats | null;
  recent_matches?: LeetifyRecentMatch[] | null;
}

/** The fields of a match (GET /v2/matches/{id}, and each item of /v3/profile/matches) that the app reads. */
export interface LeetifyMatch {
  id?: string;
  finished_at?: string;
  map_name?: string;
  team_scores?: { team_number?: number; score?: number }[] | null;
  stats?: {
    steam64_id?: string; name?: string; initial_team_number?: number; total_kills?: number; total_deaths?: number; total_assists?: number;
    dpr?: number; total_hs_kills?: number; preaim?: number; reaction_time?: number;
  }[] | null;
}

export type LeetifyErrorKind = "invalid-key" | "not-found" | "rate-limited" | "server" | "network" | "timeout" | "bad-response";

export class LeetifyError extends Error {
  constructor(public kind: LeetifyErrorKind, message: string, public status = 0, public retryAfterMs: number | null = null) {
    super(message);
  }
}

type Fetch = typeof fetch;

export class LeetifyClient {
  /** Leetify has given a profile for the key in use: a 403 since then is a private profile, not a refused key. */
  keyWorked = false;

  constructor(public apiKey: string | null = null, private fetchImpl: Fetch = fetch,
              private opts: { baseUrl?: string; timeoutMs?: number } = {}) {}

  /** The profile for a SteamID64: ratings, lifetime stats and the last ~30-50 matches. */
  async profile(steamId: string): Promise<LeetifyProfile> {
    const res = await this.raw(`/v3/profile?steam64_id=${encodeURIComponent(steamId)}`);
    try {
      const body = await res.json();
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
      if (this.apiKey) this.keyWorked = true;
      return body as LeetifyProfile;
    } catch {
      throw new LeetifyError("bad-response", "Leetify прислал ответ, который приложение не смогло прочитать", res.status);
    }
  }

  /** The matches Leetify has of a player, with their scoreboards (a match may come with that player's line only). */
  async matches(steamId: string): Promise<LeetifyMatch[]> {
    const body = await this.json(`/v3/profile/matches?steam64_id=${encodeURIComponent(steamId)}`);
    return Array.isArray(body) ? body.filter((m) => m && typeof m === "object") as LeetifyMatch[] : [];
  }

  /** One match with everybody's line. */
  async match(id: string): Promise<LeetifyMatch> {
    return ((await this.json(`/v2/matches/${encodeURIComponent(id)}`)) ?? {}) as LeetifyMatch;
  }

  private async json(path: string): Promise<unknown> {
    const res = await this.raw(path);
    try {
      return await res.json();
    } catch {
      throw new LeetifyError("bad-response", "Leetify прислал ответ, который приложение не смогло прочитать", res.status);
    }
  }

  /** True if Leetify accepts the key; false if it rejects it. Other problems throw. */
  async validateKey(): Promise<boolean> {
    try {
      await this.raw("/api-key/validate");
      return true;
    } catch (e) {
      if (e instanceof LeetifyError && e.kind === "invalid-key") return false;
      throw e;
    }
  }

  private async raw(path: string): Promise<Response> {
    // Leetify's two published client libraries disagree on the header (Authorization: Bearer vs _leetify_key),
    // so both are sent; a server that knows one ignores the other.
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
      headers._leetify_key = this.apiKey;
    }
    let res: Response;
    try {
      res = await this.fetchImpl((this.opts.baseUrl ?? LEETIFY_BASE).replace(/\/+$/, "") + path, {
        method: "GET", headers, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
    } catch (e) {
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
        throw new LeetifyError("timeout", "Leetify не ответил");
      throw new LeetifyError("network", "Leetify недоступен");
    }
    if (res.ok) return res;
    if (res.status === 401) throw new LeetifyError("invalid-key", this.apiKey ? "Leetify не принял ключ API. Проверьте его в окне программы, «Сайты и ключи»." : "Leetify требует ключ API. Добавьте его в окне программы, «Сайты и ключи».", 401);
    if (res.status === 403 || res.status === 404) throw new LeetifyError("not-found", "Нет публичного профиля Leetify", res.status);
    if (res.status === 429) throw new LeetifyError("rate-limited", "Достигнут лимит запросов к Leetify", 429, retryAfterMs(res));
    throw new LeetifyError("server", `Leetify ответил HTTP ${res.status}`, res.status);
  }
}

/** Retry-After in seconds (the date form isn't used by this API); null when absent or unreadable. */
function retryAfterMs(res: Response): number | null {
  const s = Number(res.headers.get("Retry-After"));
  return Number.isFinite(s) && s > 0 ? Math.min(s, 300) * 1000 : null;
}

const SEVERITY: Record<EvidenceClass, number> = { INSUFFICIENT_DATA: -1, NORMAL: 0, ELEVATED: 1, HIGH: 2, VERY_HIGH: 3 };

/**
 * The class the player list and the siren act on: the more severe of assess.ts (how far above average) and the
 * reputation (how implausible, bans included). Neither can lower the other, so a player the performance score
 * flags stays flagged. To let the reputation alone decide, return toEvidenceClass(rep) here.
 */
export function combineClass(performance: EvidenceClass, rep: Reputation): EvidenceClass {
  const fromRep = toEvidenceClass(rep);
  return SEVERITY[fromRep] > SEVERITY[performance] ? fromRep : performance;
}

/**
 * Turns a profile into the lobby answer: the performance score (assess.ts) combined with the reputation. Used for
 * API profiles and for profiles scraped from csst.at, so both are judged the same way. `fallbackNote` is shown when
 * assess.ts has no note of its own (e.g. to say where scraped data came from).
 */
function answerFromProfile(steamId: string, profile: LeetifyProfile, fallbackNote?: string): LobbyAnswer {
  const a = assessProfile(profile);
  const r = assessReputation(profile);
  return {
    steamId,
    classification: combineClass(a.classification, r),
    totalMatches: Math.max(a.totalMatches, r.matchesAnalyzed),
    name: a.name,
    detail: a.detail,
    note: r.tier === "BANNED" ? r.reasons[0] ?? a.note : a.note ?? fallbackNote,
    reputation: toPlayerReputation(r),
  };
}

export interface LookupOptions {
  /** Requests in flight at once. */
  concurrency?: number;
  /** Called with false when Leetify couldn't be reached at all, true when it answered (even with an error). */
  onReach?: (ok: boolean) => void;
  /** csst.at's answers for the players Leetify doesn't know (see PlayerSource.lookup); without it they have no data. */
  fallback?: (steamIds: string[]) => Promise<PlayerAnswers<LeetifyProfile>>;
  /**
   * Called once, when Leetify has answered for everybody and the csst.at fallback is about to start, with the answers
   * that are settled by then. The fallback can take a minute or more, and these players should not wait for it. The
   * players waiting for the fallback are not in this list; the list lookupLobby returns still holds everybody.
   */
  onEarly?: (answers: LobbyAnswer[]) => void;
  /**
   * Leetify answered 401 to a lookup without an API key: it wants one. The lookup doesn't stop for that; every player goes
   * to csst.at instead, and this tells the caller (who can skip Leetify next time, see skipLeetify).
   */
  onKeyRequired?: () => void;
  /** Don't ask Leetify at all (it wants a key and there is none): csst.at answers for everybody. */
  skipLeetify?: boolean;
  /**
   * Leetify refused the key (401, or 403 for every player of a lobby before the key has ever worked). The lookup doesn't
   * stop for that: csst.at answers for the players, and this tells the caller, who says so and leaves Leetify out a while.
   */
  onKeyRejected?: (message: string) => void;
}

const KEYLESS_NOTE = "Leetify без ключа API не отвечает";

/** A player csst.at missed is not an answer: the lobby asks again after this long (ms) instead of settling on "no data". */
const FALLBACK_RETRY_MS = 60_000;
/**
 * A csst.at answer the app couldn't make sense of settles as "no data", but not for the cache's six hours: a fix made
 * meanwhile would go unnoticed for the whole session. The player is looked at again after this. Long enough that the
 * lobby's other players aren't held up by it (a transient answer would hold them).
 */
const FALLBACK_RECHECK_MS = 5 * 60_000;

/**
 * Leetify answers 403 where it won't show a profile, and the app takes that to mean "no public profile" for that one
 * player. When it is the answer for every player of a lobby this big (or bigger), nobody's profile is the problem: the
 * key or its access is, and "no data" would be remembered for six hours for the whole lobby. That is an error instead.
 */
const FORBIDDEN_MIN_PLAYERS = 3;

/**
 * Looks up every player and turns each profile into an answer for the lobby. A player without a public
 * profile is an answer ("no data"); a rate limit or a network problem is a transient one the lobby retries.
 * A refused API key, or a lobby where Leetify answered 403 for everybody before the key ever worked (see
 * FORBIDDEN_MIN_PLAYERS), costs only Leetify's part: csst.at answers instead, and onKeyRejected says why. A profile the
 * analysis can't read, or an error nobody planned for, costs that one player their answer.
 */
export async function lookupLobby(client: LeetifyClient, steamIds: string[], o: LookupOptions = {}): Promise<LobbyAnswer[]> {
  const out: LobbyAnswer[] = new Array(steamIds.length);
  let next = 0;
  let rejected: LeetifyError | null = null;
  const notFound: number[] = [];
  let forbidden = 0;
  /** Leetify was left out (no key): the final "nothing found" note says so instead of guessing a private profile. */
  let keyless = o.skipLeetify === true;

  debug("leetify", "lookupLobby:", steamIds.join(", "));

  /** The answer for a profile, or null when the analysis can't make sense of it (a field of the wrong shape, say). */
  const analyse = (steamId: string, profile: LeetifyProfile, fallbackNote?: string): LobbyAnswer | null => {
    try {
      return answerFromProfile(steamId, profile, fallbackNote);
    } catch (e) {
      debug("leetify", "Couldn't read the profile of", steamId, e);
      return null;
    }
  };
  // Settled, not transient: the same data would fail the same way on the next try, and a retry waits for the whole lobby.
  const unreadable = (steamId: string, from: string): LobbyAnswer =>
    ({ steamId, classification: "INSUFFICIENT_DATA", totalMatches: 0, note: `${from} прислал профиль, который приложение не смогло прочитать` });

  const one = async (steamId: string): Promise<LobbyAnswer> => {
    let profile: LeetifyProfile;
    try {
      debug("leetify", "Fetching profile:", steamId);
      profile = await client.profile(steamId);
      o.onReach?.(true);
    } catch (e) {
      if (!(e instanceof LeetifyError)) {
        // Not a failure the client knows. Ask again later, but only about this player.
        debug("leetify", "Unexpected error while fetching", steamId, e);
        return { steamId, classification: null, totalMatches: 0, note: `Запрос к Leetify неожиданно не удался: ${e instanceof Error ? e.message : String(e)}`, transient: true };
      }
      o.onReach?.(e.kind !== "network" && e.kind !== "timeout");
      if (e.kind === "invalid-key" && !client.apiKey) {
        // No key, and Leetify wants one: not this lobby's fault. csst.at answers for the player instead.
        keyless = true;
        o.onKeyRequired?.();
        const idx = steamIds.indexOf(steamId);
        if (idx !== -1) notFound.push(idx);
        return { steamId, classification: null, totalMatches: 0, note: KEYLESS_NOTE };
      }
      if (e.kind === "invalid-key") {
        // Every later request would be refused too: csst.at answers for this player and the rest, as without a key.
        rejected ??= e;
        const idx = steamIds.indexOf(steamId);
        if (idx !== -1) notFound.push(idx);
        return { steamId, classification: null, totalMatches: 0, note: e.message };
      }
      if (e.kind === "not-found") {
        debug("leetify", "Not found on Leetify:", steamId);
        if (e.status === 403) forbidden++;
        const idx = steamIds.indexOf(steamId);
        if (idx !== -1) notFound.push(idx);
        return { steamId, classification: null, totalMatches: 0, note: "Нет на Leetify или профиль скрыт" };
      }
      if (e.kind === "rate-limited")
        return { steamId, classification: null, totalMatches: 0, note: e.message, transient: true, retryAfterMs: e.retryAfterMs ?? undefined };
      return { steamId, classification: null, totalMatches: 0, note: e.message, transient: true, retryAfterMs: e.retryAfterMs ?? undefined };
    }
    const answer = analyse(steamId, profile);
    return answer ?? unreadable(steamId, "Leetify");
  };

  const worker = async () => {
    while (next < steamIds.length) {
      const i = next++;
      if (rejected) {
        out[i] = { steamId: steamIds[i], classification: null, totalMatches: 0, note: rejected.message };
        notFound.push(i);
      } else out[i] = await one(steamIds[i]);
    }
  };
  if (o.skipLeetify) {
    steamIds.forEach((steamId, i) => {
      out[i] = { steamId, classification: null, totalMatches: 0, note: KEYLESS_NOTE };
      notFound.push(i);
    });
  } else {
    // Concurrency tuned up to 10 to speed up lobby lookups.
    await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? 10, steamIds.length)) }, worker));
  }
  // Those players are among notFound already: csst.at answers for them either way.
  if (!rejected && client.apiKey && !client.keyWorked && steamIds.length >= FORBIDDEN_MIN_PLAYERS && forbidden === steamIds.length)
    rejected = new LeetifyError("invalid-key", "Leetify отклонил все запросы (HTTP 403). Проверьте ключ API и его доступ в окне программы, «Сайты и ключи».", 403);
  if (rejected) o.onKeyRejected?.(rejected.message);

  // csst.at answers for the players Leetify doesn't know.
  if (notFound.length > 0) {
    const ids = notFound.map((i) => steamIds[i]);
    debug("leetify", "csst.at fallback for:", ids.join(", "));
    // It can take a while: whoever is settled already doesn't wait for it.
    const waiting = new Set(notFound);
    const early = out.filter((_, i) => !waiting.has(i));
    if (early.length > 0) {
      try {
        o.onEarly?.(early);
      } catch (e) {
        debug("leetify", "onEarly threw:", e); // a listener's bug is not a failed lookup
      }
    }
    const answers: PlayerAnswers<LeetifyProfile> = (await o.fallback?.(ids)) ?? new Map();
    for (const idx of notFound) {
      const steamId = steamIds[idx];
      const found = answers.get(steamId);
      if (found?.kind === "data") {
        const answer = analyse(steamId, found.data, "Данные с csst.at (у Leetify нет профиля)");
        out[idx] = answer ?? unreadable(steamId, "csst.at");
      } else if (found?.kind === "missed" && found.reason !== "broken") {
        out[idx] = {
          steamId,
          classification: null,
          totalMatches: 0,
          note: `Нет на Leetify, и csst.at не ответил: ${found.detail}`,
          transient: true,
          retryAfterMs: FALLBACK_RETRY_MS,
        };
      } else {
        const broken = found?.kind === "missed" ? found : null;
        out[idx] = {
          steamId,
          classification: "INSUFFICIENT_DATA",
          totalMatches: 0,
          // When csst.at's answer couldn't be read, "not public" would be a guess: say what actually happened.
          note: broken
            ? `Нет на Leetify или профиль скрыт. csst.at проверить не смог: ${broken.detail}`
            : keyless ? "Нет статистики на csst.at (Leetify без ключа не проверялся)" : "Нет на Leetify или профиль скрыт",
          ...(broken ? { recheckAfterMs: FALLBACK_RECHECK_MS } : {}),
        };
      }
      debug("leetify", "csst.at for", steamId, "→", found?.kind ?? "nothing", out[idx].classification, out[idx].note ?? "");
    }
  }

  return out;
}
