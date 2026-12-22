// The scoreboard of a finished match, from Leetify: Steam doesn't say who was on which team or how they did. Leetify has a match
// only when somebody in it uses Leetify, and some minutes after its end.

import type { PastMatch, Scoreboard } from "../shared/types";
import { LeetifyError, type LeetifyClient, type LeetifyMatch } from "./leetify";

/** How long after it was first seen a match can still end. */
const LONGEST_MS = 3 * 60 * 60_000;
/** Whose matches are asked for: ours, then a few players Leetify knows. */
const ASKED = 4;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Leetify's match in our words; null when it has no players. */
export function toScoreboard(m: LeetifyMatch): Scoreboard | null {
  const lines = (m.stats ?? []).flatMap((s) => {
    if (!/^\d{17}$/.test(s.steam64_id ?? "") || num(s.initial_team_number) === null) return [];
    const kills = num(s.total_kills), heads = num(s.total_hs_kills), ttd = num(s.reaction_time);
    return [{
      steamId: s.steam64_id!, name: s.name ?? "", team: s.initial_team_number!, kills, deaths: num(s.total_deaths), assists: num(s.total_assists),
      adr: num(s.dpr), hs: kills && heads !== null ? (heads / kills) * 100 : null,
      // 0 is no measurement. The time comes in seconds.
      preaim: num(s.preaim) || null, ttd: ttd ? (ttd < 10 ? ttd * 1000 : ttd) : null,
    }];
  });
  if (!lines.length) return null;
  const scores: Record<number, number> = {};
  for (const t of m.team_scores ?? []) if (num(t.team_number) !== null && num(t.score) !== null) scores[t.team_number!] = t.score!;
  return { scores, lines };
}

/** It can be that match by its map and its time. */
export function couldBe(m: LeetifyMatch, past: PastMatch): boolean {
  const end = Date.parse(m.finished_at ?? "");
  return m.map_name === past.map && end >= past.at && end <= past.at + LONGEST_MS;
}

/** At least half of the players we saw are on it. */
export function hasPlayers(b: Scoreboard, past: PastMatch): boolean {
  const seen = past.then.filter((r) => r.steamId && r.steamId !== past.localSteamId && !r.isLocal && !r.via).map((r) => r.steamId!);
  const there = new Set(b.lines.map((l) => l.steamId));
  const found = seen.filter((id) => there.has(id)).length;
  return found > 0 && found * 2 >= seen.length;
}

/** The match's scoreboard; "none" when Leetify doesn't have it (yet), "key" when it wants an API key. Other trouble is thrown. */
export async function findScoreboard(leetify: Pick<LeetifyClient, "apiKey" | "matches" | "match">, past: PastMatch): Promise<Scoreboard | "none" | "key"> {
  if (!leetify.apiKey) return "key";
  const local = past.localSteamId ?? past.then.find((r) => r.isLocal)?.steamId;
  const known = past.then.filter((r) => r.steamId && r.detail?.source === "leetify").map((r) => r.steamId!);
  const tried = new Set<string>();
  for (const id of [...new Set([...(local ? [local] : []), ...known])].slice(0, ASKED)) {
    try {
      for (const m of await leetify.matches(id)) {
        if (!couldBe(m, past) || (m.id && tried.has(m.id))) continue;
        if (m.id) tried.add(m.id);
        let b = toScoreboard(m);
        if ((!b || b.lines.length < 6) && m.id) b = toScoreboard(await leetify.match(m.id));
        if (b && hasPlayers(b, past)) return b;
      }
    } catch (e) {
      if (e instanceof LeetifyError && e.kind === "invalid-key") return "key";
      if (!(e instanceof LeetifyError && e.kind === "not-found")) throw e;
    }
  }
  return "none";
}
