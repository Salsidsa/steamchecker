// FACEIT Data API v4 client for looking up CS2 skill level and Elo by Steam64 ID.

import type { FaceitRankInfo } from "../shared/types";
import { askEach, missed, NOTHING, type PlayerAnswer, type PlayerAnswers, type PlayerSource } from "./player-source";

const BASE_URL = "https://open.faceit.com/data/v4";
const TIMEOUT_MS = 8_000;
const CONCURRENCY = 4;

interface FaceitGameStats {
  skill_level?: unknown;
  faceit_elo?: unknown;
}

interface FaceitPlayerResponse {
  games?: {
    cs2?: FaceitGameStats | null;
  } | null;
}

function validLevel(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const n = Math.floor(v);
  return n >= 1 && n <= 10 ? n : null;
}

function validElo(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
  return Math.round(v);
}

/** Parses `games.cs2` from a FACEIT Data API v4 player payload; returns null if neither level nor Elo is usable. */
export function parseFaceitPlayer(data: unknown): FaceitRankInfo | null {
  if (!data || typeof data !== "object") return null;
  const cs2 = (data as FaceitPlayerResponse).games?.cs2;
  if (!cs2 || typeof cs2 !== "object") return null;
  const level = validLevel(cs2.skill_level);
  const elo = validElo(cs2.faceit_elo);
  if (level === null && elo === null) return null;
  return { level, elo };
}

/** Queries FACEIT Data API v4 for CS2 skill levels and Elo using a server-side Bearer API key. */
export class FaceitClient implements PlayerSource<FaceitRankInfo> {
  constructor(
    public apiKey: string | null,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get enabled(): boolean {
    return !!this.apiKey?.trim();
  }

  async lookup(steamIds: string[]): Promise<PlayerAnswers<FaceitRankInfo>> {
    return askEach(steamIds, (id) => this.ask(id), { concurrency: CONCURRENCY });
  }

  private async ask(steamId: string): Promise<PlayerAnswer<FaceitRankInfo>> {
    const key = this.apiKey?.trim();
    if (!key) return missed("key", "ключа FACEIT нет");
    let body: unknown;
    try {
      const res = await this.fetchImpl(`${BASE_URL}/players?game=cs2&game_player_id=${encodeURIComponent(steamId)}`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 404) return NOTHING; // no CS2 FACEIT profile
      if (res.status === 401 || res.status === 403) return missed("key", "FACEIT не принял ключ API.");
      if (!res.ok) return missed("unavailable", `HTTP ${res.status}`);
      body = await res.json();
    } catch (e) {
      return missed("unavailable", e instanceof Error ? e.message : String(e));
    }
    const rank = parseFaceitPlayer(body);
    return rank ? { kind: "data", data: rank } : NOTHING;
  }
}
