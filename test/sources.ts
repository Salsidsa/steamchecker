// Stand-ins for the sites, shared by the tests.

import type { CsstPage } from "../src/main/csst";
import type { LeetifyProfile } from "../src/main/leetify";
import { NOTHING, type PlayerAnswer, type PlayerSource } from "../src/main/player-source";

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
