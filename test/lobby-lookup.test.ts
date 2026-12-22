import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CsrepSite, type CsrepProfile } from "../src/main/csrep";
import { CsstSite, type CsstPage } from "../src/main/csst";
import { LeetifyClient } from "../src/main/leetify";
import type { LobbyAnswer } from "../src/main/lobby";
import { BUSY_RECHECK_MS, ENRICHMENT_RECHECK_MS, lookupLobbyPlayers, type LobbyLookupDeps } from "../src/main/lobby-lookup";
import { dataOf, missed, NO_SOURCE, WatchedSource, type PlayerSource } from "../src/main/player-source";
import { AVERAGE } from "./profiles";
import { csstWith, fakeSource } from "./sources";

// The real sites behind fake fetches: what is tested is what a site's hiccup does to the players' answers.

const ID = (n: number) => String(76561198000000500n + BigInt(n));
const IDS = [1, 2, 3, 4].map(ID);
const idIn = (url: unknown) => /\d{17}/.exec(String(url))?.[0] ?? "";

const CSREP_PAGE = `<h1>p</h1><button><span>0 Bans</span></button><button><span>0 Flags</span></button><div>Trust Score <span>88%</span></div>`;
const CSST_PAGE = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8");
const CHALLENGE = () => new Response("<title>Just a moment...</title>", { status: 403, headers: { "cf-mitigated": "challenge" } });

type Answer = (steamId: string) => Response;
const asFetch = (answer: Answer) => vi.fn(async (url: unknown) => answer(idIn(url)));
const csrepPage: Answer = () => new Response(CSREP_PAGE);
const csstPage: Answer = (id) => new Response(CSST_PAGE.replaceAll("76561198034202275", id));
const leetifyKnows = () => new LeetifyClient("k", asFetch(() => Response.json({ ...AVERAGE(), ranks: { leetify: 1, premier: 15000, faceit: 6 } })) as unknown as typeof fetch);
/** A clock three minutes on at every look, so each try counts (they count at most once in two minutes). */
const stepping = () => { let t = 0; return () => (t += 3 * 60_000); };
const csrepSite = (answer: Answer) => new CsrepSite(asFetch(answer), { delayMs: 0, now: stepping() });
const csstSite = (answer: Answer) => new CsstSite({ fetchImpl: asFetch(answer), delayMs: 0, now: stepping() });

const deps = (over: Partial<LobbyLookupDeps>): LobbyLookupDeps => ({
  leetify: leetifyKnows(), csrep: NO_SOURCE, csst: NO_SOURCE, skipLeetify: false,
  onKeyRequired: () => {}, onLeetifyReach: () => {}, ...over,
});
/** undefined: the answer is kept for the lobby cache's usual six hours. */
const rechecks = (out: LobbyAnswer[]) => out.map((a) => a.recheckAfterMs);
const SOON = ENRICHMENT_RECHECK_MS;

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("what the rows show before every site is done", () => {
  it("shows csst.at's numbers while csrep.gg is still out, without a Leetify key too", async () => {
    let csrepDone!: () => void;
    const slow: LobbyLookupDeps["csrep"] = { enabled: true, lookup: async (ids) => { await new Promise<void>((r) => (csrepDone = r)); return new Map(ids.map((id) => [id, { kind: "nothing" } as const])); } };
    const early: LobbyAnswer[][] = [];
    const done = lookupLobbyPlayers(deps({ csrep: slow, csst: csstSite(csstPage), skipLeetify: true }), IDS, (a) => early.push(a));
    await vi.waitFor(() => expect(early.length).toBeGreaterThan(0));
    expect(early.at(-1)!.map((a) => a.csst?.premier)).toEqual([26235, 26235, 26235, 26235]);
    csrepDone();
    expect((await done).map((a) => a.csst?.premier)).toEqual([26235, 26235, 26235, 26235]);
  });
});

describe("a site's hiccup isn't remembered as 'no data'", () => {
  it("keeps everybody's answer for the usual time when every site answered", async () => {
    const out = await lookupLobbyPlayers(deps({ csrep: csrepSite(csrepPage), csst: csstSite(csstPage) }), IDS);
    expect(out.map((a) => a.csrep?.trustScore)).toEqual([88, 88, 88, 88]);
    expect(out.map((a) => a.csst?.premier)).toEqual([26235, 26235, 26235, 26235]);
    expect(rechecks(out)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("asks again soon when csst.at is down, though Leetify knows the players", async () => {
    const out = await lookupLobbyPlayers(deps({ csst: csstSite(() => new Response("", { status: 500 })) }), IDS);
    expect(out.map((a) => a.classification)).toEqual(["NORMAL", "NORMAL", "NORMAL", "NORMAL"]);
    expect(rechecks(out)).toEqual([SOON, SOON, SOON, SOON]);
  });

  it("asks again soon about the player csst.at failed for, and only about that one", async () => {
    const out = await lookupLobbyPlayers(deps({ csst: csstSite((id) => (id === ID(3) ? new Response("", { status: 502 }) : csstPage(id))) }), IDS);
    expect(rechecks(out)).toEqual([undefined, undefined, SOON, undefined]);
  });

  it("asks again soon when csst.at's page didn't finish loading, and shows what did load meanwhile", async () => {
    const loaded = dataOf((await csstSite(csstPage).lookup([IDS[0]])).get(IDS[0]))!.summary!;
    const csst = fakeSource<CsstPage>(() => ({ kind: "data", data: { summary: { ...loaded, aim: null }, leetify: null }, unfinished: true }));
    const out = await lookupLobbyPlayers(deps({ csst }), [IDS[0]]);
    expect(rechecks(out)).toEqual([SOON]);
    expect(out[0].csst?.premier).toBe(26235);
  });

  it("asks csrep.gg, which has time for a few at once, about strangers before us and our friends", async () => {
    const csrep = fakeSource<CsrepProfile>(() => missed("busy", "HTTP 429"));
    const csst = fakeSource<CsstPage>(() => ({ kind: "nothing" }));
    await lookupLobbyPlayers(deps({ csrep, csst, known: new Set([IDS[0], IDS[2]]) }), IDS);
    expect(csrep.calls).toEqual([[IDS[1], IDS[3], IDS[0], IDS[2]]]);
    expect(csst.calls).toEqual([IDS]);
  });

  it("asks again in a minute about the players csrep.gg had no time for", async () => {
    const out = await lookupLobbyPlayers(deps({ csrep: csrepSite((id) => (id === ID(1) ? csrepPage(id) : new Response("", { status: 429 }))) }), IDS);
    expect(out[0].csrep?.trustScore).toBe(88);
    expect(rechecks(out)).toEqual([undefined, BUSY_RECHECK_MS, BUSY_RECHECK_MS, BUSY_RECHECK_MS]);
  });

  it("keeps CSRep for the players read before Cloudflare stepped in, and asks again soon only for the rest", async () => {
    const out = await lookupLobbyPlayers(deps({ csrep: csrepSite((id) => (id === ID(1) ? csrepPage(id) : CHALLENGE())) }), IDS);
    expect(out.map((a) => a.csrep?.trustScore)).toEqual([88, undefined, undefined, undefined]);
    expect(rechecks(out)).toEqual([undefined, SOON, SOON, SOON]);
  });

  it("a page that breaks off halfway is a hiccup too", async () => {
    const cut = () => new Response(new ReadableStream({ start: (c) => c.error(new TypeError("terminated")) }));
    const out = await lookupLobbyPlayers(deps({ csrep: csrepSite((id) => (id === ID(2) ? cut() : csrepPage(id))) }), IDS);
    expect(rechecks(out)).toEqual([undefined, SOON, undefined, undefined]);
  });

  it("a player a site doesn't know is an answer, not a hiccup", async () => {
    const gone = () => new Response("", { status: 404 });
    const settled = [undefined, undefined, undefined, undefined];
    expect(rechecks(await lookupLobbyPlayers(deps({ csrep: csrepSite(gone) }), IDS))).toEqual(settled);
    // csst.at also says 404 of a player it is only starting to load, so it is believed the third time.
    const csst = csstSite(gone), rounds = [];
    for (let i = 0; i < 3; i++) rounds.push(rechecks(await lookupLobbyPlayers(deps({ csst }), IDS)));
    expect(rounds).toEqual([[SOON, SOON, SOON, SOON], [SOON, SOON, SOON, SOON], settled]);
  });

  it("asks again soon about a player csrep.gg hasn't scored yet, and has the score as soon as there is one", async () => {
    let scored = false;
    const unrated = CSREP_PAGE.replace("<span>88%</span>", "<span>—</span> Unrated Account Flags 100");
    const site = new WatchedSource("site", csrepSite((id) => new Response(id === IDS[1] && !scored ? unrated : CSREP_PAGE)), { onStatus: () => {} });
    const first = await lookupLobbyPlayers(deps({ csrep: site }), IDS);
    expect(first.map((a) => a.csrep?.trustScore)).toEqual([88, null, 88, 88]);
    expect(rechecks(first)).toEqual([undefined, SOON, undefined, undefined]);
    scored = true;
    const second = await lookupLobbyPlayers(deps({ csrep: site }), [IDS[1]]);
    expect(second.map((a) => a.csrep?.trustScore)).toEqual([88]);
    expect(rechecks(second)).toEqual([undefined]);
  });

  it("the second look costs a request only at the site that missed the players", async () => {
    let csstUp = false;
    const csrepFetch = asFetch(csrepPage);
    const watched = <T>(s: PlayerSource<T>) => new WatchedSource("site", s, { onStatus: () => {} });
    const d = deps({
      csrep: watched(new CsrepSite(csrepFetch, { delayMs: 0 })),
      csst: watched(csstSite((id) => (csstUp ? csstPage(id) : new Response("", { status: 500 })))),
    });
    await lookupLobbyPlayers(d, IDS);
    csstUp = true;
    const out = await lookupLobbyPlayers(d, IDS);
    expect(csrepFetch).toHaveBeenCalledTimes(IDS.length); // once each, over both lookups
    expect(out.map((a) => a.csrep?.trustScore)).toEqual([88, 88, 88, 88]);
    expect(out.map((a) => a.csst?.premier)).toEqual([26235, 26235, 26235, 26235]);
    expect(rechecks(out)).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("answers that go out before every site is done", () => {
  it("are marked for another look, in case the app closes before the rest arrives", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const early: LobbyAnswer[][] = [];
    const missing = new LeetifyClient("k", asFetch((id) => (id === ID(2) ? new Response("{}", { status: 404 }) : Response.json(AVERAGE()))) as unknown as typeof fetch);
    const done = lookupLobbyPlayers(deps({ leetify: missing, csst: csstWith(() => null, () => gate) }), [ID(1), ID(2)], (a) => early.push(a));
    await vi.waitFor(() => expect(early).toHaveLength(1));
    expect(early[0].map((a) => [a.steamId, a.recheckAfterMs])).toEqual([[ID(1), SOON]]);
    release();
    expect(rechecks(await done)).toEqual([undefined, undefined]);
  });
});

describe("csst.at as Leetify's fallback", () => {
  const nobody = () => new LeetifyClient("k", asFetch(() => new Response("{}", { status: 404 })) as unknown as typeof fetch);

  it("stands in with its Leetify numbers, and is asked once for both", async () => {
    const csst = csstWith((id) => (id === ID(1) ? AVERAGE() : null));
    const out = await lookupLobbyPlayers(deps({ leetify: nobody(), csst }), [ID(1), ID(2)]);
    expect(csst.calls).toEqual([[ID(1), ID(2)]]);
    expect(out[0]).toMatchObject({ classification: "NORMAL", note: expect.stringMatching(/csst\.at/) });
    expect(out[1]).toMatchObject({ classification: "INSUFFICIENT_DATA", note: "Нет на Leetify или профиль скрыт" });
  });

  it("a player csst.at missed has no answer yet", async () => {
    const out = await lookupLobbyPlayers(deps({ leetify: nobody(), csst: fakeSource(() => missed("unavailable", "HTTP 503")) }), [ID(1)]);
    expect(out[0]).toMatchObject({ classification: null, transient: true, note: expect.stringContaining("HTTP 503") });
  });
});
