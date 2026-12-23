// The scoreboard of a finished match, from Leetify: Steam doesn't say who was on which team or how they did. Leetify has a match
// only when somebody in it uses Leetify, and some minutes after its end.

import type { PastMatch, Scoreboard } from "../shared/types";
import { LeetifyError, type LeetifyClient, type LeetifyMatch } from "./leetify";

/**
 * How far Leetify's time for a match can be from when we first saw it. Its `finished_at` is in fact when the match began (seen on
 * 2026-12-22: 22 seconds before our first sight of it): earlier than ours, by a lot when the app was started mid-match.
 */
const EARLIER_MS = 90 * 60_000, LATER_MS = 3 * 60 * 60_000;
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
  const time = Date.parse(m.finished_at ?? "");
  return m.map_name === past.map && time >= past.at - EARLIER_MS && time <= past.at + LATER_MS;
}

/** How many of the players we saw are on it; 0 when that is under half. Friends play the next match too, so strangers count when there are any. */
export function sharedPlayers(b: Scoreboard, past: PastMatch): number {
  const all = past.then.filter((r) => r.steamId && r.steamId !== past.localSteamId && !r.isLocal && !r.via), strangers = all.filter((r) => !r.friend);
  const seen = strangers.length ? strangers : all, there = new Set(b.lines.map((l) => l.steamId));
  const found = seen.filter((r) => there.has(r.steamId!)).length;
  return found * 2 >= seen.length ? found : 0;
}

/** The match's scoreboard; "none" when Leetify doesn't have it (yet), "key" when it wants an API key. Other trouble is thrown. */
export async function findScoreboard(leetify: Pick<LeetifyClient, "apiKey" | "matches" | "match">, past: PastMatch): Promise<Scoreboard | "none" | "key"> {
  if (!leetify.apiKey) return "key";
  const local = past.localSteamId ?? past.then.find((r) => r.isLocal)?.steamId;
  const known = past.then.filter((r) => r.steamId && r.detail?.source === "leetify").map((r) => r.steamId!);
  const tried = new Set<string>();
  for (const id of [...new Set([...(local ? [local] : []), ...known])].slice(0, ASKED)) {
    let best: Scoreboard | null = null, most = 0, off = Infinity;
    try {
      for (const m of await leetify.matches(id)) {
        if (!couldBe(m, past) || (m.id && tried.has(m.id))) continue;
        if (m.id) tried.add(m.id);
        let b = toScoreboard(m);
        if ((!b || b.lines.length < 6) && m.id) b = toScoreboard(await leetify.match(m.id));
        const shared = b ? sharedPlayers(b, past) : 0, away = Math.abs(Date.parse(m.finished_at!) - past.at);
        if (shared > most || (shared > 0 && shared === most && away < off)) [best, most, off] = [b, shared, away];
      }
      if (best) return best;
    } catch (e) {
      if (e instanceof LeetifyError && e.kind === "invalid-key") return "key";
      if (!(e instanceof LeetifyError && e.kind === "not-found")) throw e;
    }
  }
  return "none";
}
