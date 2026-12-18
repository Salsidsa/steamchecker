// Stand-ins for the sites, shared by the tests.

import type { CsstPage } from "../src/main/csst";
import type { LeetifyProfile } from "../src/main/leetify";
import { NOTHING, type PlayerAnswer, type PlayerSource } from "../src/main/player-source";
import type { CsstSummary } from "../src/shared/types";

/** A site that answers from `answer`, and keeps what it was asked. */
export function fakeSource<T>(answer: (steamId: string) => PlayerAnswer<T>, before?: () => Promise<void>): PlayerSource<T> & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    enabled: true,
    calls,
    lookup: async (ids) => {
      calls.push([...ids]);
      await before?.();
      return new Map(ids.map((id) => [id, answer(id)]));
    },
  };
}

/** csst.at with only Leetify numbers for the players `profile` knows; `before` holds its answer back. */
export function csstWith(profile: (steamId: string) => LeetifyProfile | null, before?: () => Promise<void>) {
  return fakeSource<CsstPage>((id) => {
    const leetify = profile(id);
    return leetify ? { kind: "data", data: { summary: null, leetify } } : NOTHING;
  }, before);
}

/** What csst.at's page says about a player nothing is known of, with what is. */
export const summary = (o: Partial<CsstSummary> = {}): CsstSummary => ({
  name: null, premier: null, premierPeak: null, faceitElo: null, faceitLevel: null, faceitMatches: null, faceitWinrate: null, faceitKd: null,
  faceitHsPct: null, faceitAdr: null, faceitLastMatch: null, steamCreatedAt: null, xpLevel: null, commendations: null, country: null,
  kd: null, aim: null, preaim: null, reactionMs: null, leetifyRating: null, hsKills: null, tones: {}, faceitPending: false, ...o,
});
/** Strong numbers and no FACEIT to explain them: the class HIGH. */
export const STRONG = summary({ aim: 95, reactionMs: 440, tones: { reaction: "orange" } });
/** Numbers csst.at shows in red, and no FACEIT: the class VERY_HIGH. */
export const BLATANT = summary({ aim: 97, reactionMs: 350, tones: { reaction: "red" } });
