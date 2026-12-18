// One lookup of a lobby's players across every source: Leetify (optional), csst.at (once for everybody, also Leetify's
// fallback), CSRep.GG and FACEIT. Answers that are settled early go out through onEarly, and the sites' later answers are
// folded into them as they arrive.

import type { FaceitRankInfo } from "../shared/types";
import type { CsrepProfile } from "./csrep";
import type { CsstPage } from "./csst";
import { enrichAnswerWithCsrep, enrichAnswerWithCsst, enrichAnswerWithFaceit } from "./enrich";
import { LeetifyError, lookupLobby, type LeetifyClient, type LeetifyProfile } from "./leetify";
import { LookupBlocked, type LobbyAnswer } from "./lobby";
import { dataOf, NOTHING, isSettled, type PlayerAnswer, type PlayerAnswers, type PlayerSource } from "./player-source";

/** A player one of the sites missed is asked again after this long (ms). */
export const ENRICHMENT_RECHECK_MS = 3 * 60_000;
/** The same for a player a site had no time for (it takes a few a minute). */
export const BUSY_RECHECK_MS = 60_000;

export interface LobbyLookupDeps {
  leetify: LeetifyClient;
  csrep: PlayerSource<CsrepProfile>;
  /** Its Leetify numbers are also Leetify's fallback, so csst.at is asked once per player. */
  csst: PlayerSource<CsstPage>;
  faceit: PlayerSource<FaceitRankInfo>;
  /** Us and our friends: asked about last where a site has time for only a few players at once (csrep.gg). */
  known?: ReadonlySet<string>;
  leetifyConcurrency?: number;
  /** Leave Leetify out: it wants a key and there is none. */
  skipLeetify: boolean;
  onKeyRequired: () => void;
  onLeetifyReach: (ok: boolean) => void;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function ask<T>(source: PlayerSource<T>, steamIds: string[]): Promise<PlayerAnswers<T>> {
  return source.enabled && steamIds.length > 0 ? source.lookup(steamIds) : Promise.resolve(new Map());
}

/** The part of csst.at's answer that stands in for Leetify's. */
function leetifyPart(answer: PlayerAnswer<CsstPage> | undefined): PlayerAnswer<LeetifyProfile> {
  if (answer?.kind !== "data") return answer ?? NOTHING;
  return answer.data.leetify ? { kind: "data", data: answer.data.leetify } : NOTHING;
}

export async function lookupLobbyPlayers(
  d: LobbyLookupDeps,
  steamIds: string[],
  onEarly?: (answers: LobbyAnswer[]) => void,
): Promise<LobbyAnswer[]> {
  // What each site has said so far; empty while it is still out.
  let csrep: PlayerAnswers<CsrepProfile> = new Map();
  let csst: PlayerAnswers<CsstPage> = new Map();
  let faceit: PlayerAnswers<FaceitRankInfo> = new Map();
  let earlyAnswers: LobbyAnswer[] | null = null;
  let lobbyDone = false;
  let faceitPromise: Promise<void> | null = null;

  /** The site has yet to say something about this player: it missed them, or isn't done. A refused key won't change its mind. */
  const owes = (source: PlayerSource<unknown>, answer: PlayerAnswer<unknown> | undefined): boolean =>
    source.enabled && (!answer || (!isSettled(answer) && !(answer.kind === "missed" && answer.reason === "key")));

  /** The sites fill in what they know; a player one of them owes an answer for is asked again soon. */
  const enrich = (list: LobbyAnswer[]): LobbyAnswer[] =>
    list.map((a) => {
      if (!a.steamId) return a;
      const fromCsrep = csrep.get(a.steamId), fromCsst = csst.get(a.steamId), fromFaceit = faceit.get(a.steamId);
      let next = enrichAnswerWithCsrep(a, dataOf(fromCsrep));
      next = enrichAnswerWithFaceit(next, dataOf(fromFaceit));
      next = enrichAnswerWithCsst(next, dataOf(fromCsst)?.summary ?? undefined);
      // FACEIT is asked only about the players nobody else had a level for: no answer there means nothing.
      const again = owes(d.csrep, fromCsrep) || owes(d.csst, fromCsst) || (!!fromFaceit && owes(d.faceit, fromFaceit));
      const busy = [fromCsrep, fromCsst, fromFaceit].some((x) => x?.kind === "missed" && x.reason === "busy");
      const soon = busy ? BUSY_RECHECK_MS : ENRICHMENT_RECHECK_MS;
      return again && !next.transient ? { ...next, recheckAfterMs: Math.min(next.recheckAfterMs ?? soon, soon) } : next;
    });
  const reEmit = () => {
    if (!lobbyDone && earlyAnswers && onEarly) onEarly(enrich(earlyAnswers));
  };

  const startFaceit = (known: LobbyAnswer[]): Promise<void> => {
    const missing = steamIds.filter((id) => {
      const ans = known.find((a) => a.steamId === id);
      return !ans || (ans.detail?.metrics.faceit == null && dataOf(csst.get(id))?.summary?.faceitLevel == null);
    });
    return (faceitPromise ??= ask(d.faceit, missing).then((answers) => {
      faceit = answers;
      if (answers.size > 0) reEmit();
    }));
  };

  const strangersFirst = [...steamIds.filter((id) => !d.known?.has(id)), ...steamIds.filter((id) => d.known?.has(id))];
  const csrepPromise = ask(d.csrep, strangersFirst).then((answers) => {
    csrep = answers;
    if (answers.size > 0) reEmit();
  });
  const csstPromise = ask(d.csst, steamIds).then((answers) => {
    csst = answers;
    if (answers.size > 0) reEmit();
  });

  try {
    const [rawAnswers] = await Promise.all([
      lookupLobby(d.leetify, steamIds, {
        concurrency: d.leetifyConcurrency,
        fallback: async (ids) => {
          await csstPromise;
          return new Map(ids.map((id) => [id, leetifyPart(csst.get(id))]));
        },
        skipLeetify: d.skipLeetify,
        onKeyRequired: d.onKeyRequired,
        onEarly: onEarly
          ? (answers) => {
            earlyAnswers = answers;
            void startFaceit(answers);
            onEarly(enrich(answers));
          }
          : undefined,
        onReach: d.onLeetifyReach,
      }),
      csrepPromise,
      csstPromise,
    ]);
    lobbyDone = true;
    await startFaceit(rawAnswers);
    return enrich(rawAnswers);
  } catch (e) {
    // A rejected key fails the same way every time: tell the lobby, which then waits for a new key (or a new match).
    if (e instanceof LeetifyError && e.kind === "invalid-key") throw new LookupBlocked(message(e));
    throw new Error(message(e));
  }
}
