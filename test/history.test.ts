import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeetifyError, type LeetifyMatch } from "../src/main/leetify";
import { MatchHistory, type HistoryDeps } from "../src/main/history";
import type { LobbyAnswer } from "../src/main/lobby";
import { findScoreboard, toScoreboard } from "../src/main/scoreboard";
import type { CsrepSummary, CsstSummary, LobbyRow, MatchState, PastMatch, Scoreboard } from "../src/shared/types";

const MIN = 60_000, HOUR = 60 * MIN;
const ID = (n: number) => String(76561198000000000n + BigInt(n));
const csst = (aim: number) => ({ aim, preaim: 9, reactionMs: 600, faceitLastMatch: null }) as unknown as CsstSummary;
const csrep = { trustScore: 99, statisticalTrust: 99 } as unknown as CsrepSummary;
const row = (n: number, o: Partial<LobbyRow> = {}): LobbyRow => ({
  slot: n, name: `p${n}`, steamId: ID(n), side: null, isLocal: n === 0, classification: "NORMAL", totalMatches: 30, status: "ok", detail: null, reputation: null,
  csrep, csst: csst(60), note: null, groupId: null, groupName: null, ...o,
});
const rows = (...ns: number[]) => ns.map((n) => row(n));
const match = (o: Partial<MatchState> = {}): MatchState => ({ map: "de_mirage", mode: "premier", phase: "live", localSteamId: ID(0), players: [], ...o });
const board: Scoreboard = {
  scores: { 2: 13, 3: 7 },
  lines: [0, 1, 2, 3, 4, 9].map((n, i) => ({ steamId: ID(n), name: `n${n}`, team: i % 2 ? 3 : 2, kills: 10, deaths: 9, assists: 1, adr: 80, hs: 50, preaim: 9, ttd: 600 })),
};

let dir: string, now: number, busy: boolean;
const lookup = vi.fn(async (ids: string[]): Promise<LobbyAnswer[]> => ids.map((steamId) => ({ steamId, classification: "NORMAL", totalMatches: 30, csst: csst(95), csrep }) as LobbyAnswer));
const findBoard = vi.fn(async (_m: PastMatch): Promise<Scoreboard | "none" | "key"> => "none");
const make = (o: Partial<HistoryDeps> = {}) => new MatchHistory({ file: join(dir, "history.json"), lookup, findBoard, busy: () => busy, onChange: () => {}, now: () => now, ...o });
const settle = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sc-history-"));
  now = 1_800_000_000_000;
  busy = false;
  vi.clearAllMocks();
  findBoard.mockImplementation(async () => "none");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("MatchHistory", () => {
  it("keeps Premier and Competitive matches once they are over, across a restart", () => {
    const h = make();
    h.record(match({ mode: "casual" }), rows(0, 1, 2));
    h.next();
    h.record(match(), rows(0, 1, 2));
    expect(h.summaries).toEqual([]); // still going on
    h.next();
    now += HOUR;
    h.record(match({ map: "de_nuke", mode: "competitive" }), rows(0, 3, 4));
    h.next();
    expect(h.summaries.map((m) => m.map)).toEqual(["de_nuke", "de_mirage"]);
    expect(make().summaries).toEqual(h.summaries);
  });

  it("keeps the newest twenty", () => {
    const h = make();
    for (let i = 0; i < 23; i++) {
      now += HOUR;
      h.record(match(), rows(0, 10 * i + 1, 10 * i + 2));
      h.next();
    }
    expect(h.summaries).toHaveLength(20);
    expect(h.summaries[0].at).toBe(now);
    expect(JSON.parse(readFileSync(join(dir, "history.json"), "utf8")).matches.length).toBeLessThanOrEqual(21);
  });

  it("goes on with the match after a restart, but not with one of the same party on the same map", () => {
    const first = make();
    first.record(match(), rows(0, 1, 2, 3, 4, 5, 6, 7, 8, 9));
    first.stop();
    now += 10 * MIN;
    const h = make();
    h.record(match(), rows(0, 1, 2)); // the players turn up one after another
    h.record(match(), rows(0, 1, 2, 3, 4, 5, 6));
    h.next();
    expect(h.summaries).toHaveLength(1);
    expect(h.summaries[0].at).toBe(now - 10 * MIN);
    now += HOUR;
    h.record(match(), rows(0, 1, 2, 3, 4, 15, 16, 17, 18, 19));
    h.next();
    expect(h.summaries).toHaveLength(2);
  });

  it("is another match with the same party on the same map, however few strangers were seen", () => {
    const h = make(), party = [0, 1, 2, 3, 4].map((n) => row(n, { friend: n > 0 }));
    h.record(match(), [...party, ...rows(5, 6, 7, 8)]);
    h.next();
    now += HOUR;
    h.record(match(), party);
    h.record(match(), [...party, ...rows(15, 16, 17, 18)]);
    h.next();
    expect(h.summaries).toHaveLength(2);
  });

  it("keeps who left when the match goes on after a reconnect, and doesn't begin with a guess", () => {
    const h = make();
    h.record(match(), [row(0), row(40, { via: "profile" })]);
    h.next();
    expect(h.summaries).toEqual([]);
    h.record(match(), rows(0, 1, 2, 3, 4, 5));
    h.next();
    now += 5 * MIN;
    for (let i = 0; i < 2; i++) h.record(match(), rows(0, 1, 2, 3, 4));
    h.next();
    expect(h.summaries).toHaveLength(1);
    expect(h.open(h.summaries[0].id)!.then.map((r) => r.name)).toEqual(["p0", "p1", "p2", "p3", "p4", "p5"]);
  });

  it("keeps the numbers csst.at's page hadn't loaded this time", async () => {
    const h = make();
    h.record(match(), [row(0), row(1, { csst: { ...csst(98), preaim: 6, faceitPending: false, tones: { aim: "red" } } as unknown as CsstSummary })]);
    h.next();
    now += 7 * HOUR;
    lookup.mockImplementationOnce(async (ids) => ids.map((steamId) => ({ steamId, classification: null, totalMatches: 0, csrep, csst: { aim: null, preaim: null, reactionMs: null, faceitLastMatch: null, faceitPending: true, tones: {} }, recheckAfterMs: MIN }) as unknown as LobbyAnswer));
    h.open(h.summaries[0].id);
    await settle();
    const got = h.open(h.summaries[0].id)!.now[ID(1)];
    expect(got.row.csst).toMatchObject({ aim: 98, preaim: 6, faceitPending: false, tones: { aim: "red" } });
    expect(got.due).toBe(now + MIN);
    lookup.mockClear();
    now += MIN;
    h.open(h.summaries[0].id);
    await settle();
    expect(lookup).toHaveBeenCalled(); // the rest of the answer
  });

  it("keeps a player's numbers while they are being asked for again", () => {
    const h = make();
    h.record(match(), [row(0), row(1)]);
    h.record(match(), [row(0), row(1, { status: "loading", csst: null })]);
    h.next();
    expect(h.open(h.summaries[0].id)!.then[1].csst!.aim).toBe(60);
  });

  it("looks the players up again only when the match is opened, is old enough and no match is on", async () => {
    const h = make();
    h.record(match(), rows(0, 1, 2));
    h.next();
    const { id } = h.summaries[0];
    h.open(id);
    await settle();
    expect(lookup).not.toHaveBeenCalled();
    now += 7 * HOUR;
    busy = true;
    h.open(id);
    await settle();
    expect(lookup).not.toHaveBeenCalled();
    busy = false;
    expect(h.open(id)!.checking).toBe(true);
    await settle();
    expect(lookup.mock.calls.flatMap(([ids]) => ids).sort()).toEqual([ID(0), ID(1), ID(2)]);
    const m = h.open(id)!;
    expect([m.then[1].csst!.aim, m.now[ID(1)].row.csst!.aim, m.checking]).toEqual([60, 95, false]);
    await settle();
    expect(lookup).toHaveBeenCalledTimes(2); // two at a time, and not again
  });

  it("stops looking players up when a match begins, and when the page is closed", async () => {
    for (const stop of [() => { busy = true; }, () => { now += MIN; }]) {
      lookup.mockClear();
      busy = false;
      const h = make({ file: join(dir, `${Math.random()}.json`) });
      h.record(match(), rows(0, 1, 2, 3, 4, 5).map((r) => ({ ...r, csrep: null })));
      h.next();
      lookup.mockImplementationOnce(async () => { stop(); return []; });
      h.open(h.summaries[0].id);
      await settle();
      expect(lookup).toHaveBeenCalledTimes(1);
    }
  });

  it("takes nothing away when a site doesn't answer this time", async () => {
    const h = make();
    h.record(match(), rows(0, 1));
    h.next();
    now += 7 * HOUR;
    lookup.mockImplementationOnce(async (ids) => ids.map((steamId) => ({ steamId, classification: null, totalMatches: 0, csst: null, csrep: { ...csrep, trustScore: 50 } }) as unknown as LobbyAnswer));
    h.open(h.summaries[0].id);
    await settle();
    const { row: r } = h.open(h.summaries[0].id)!.now[ID(1)];
    expect([r.csst!.aim, r.csrep!.trustScore]).toEqual([60, 50]);
  });

  it("asks for the scoreboard after the match, less and less often, for a day", async () => {
    const h = make();
    h.record(match(), rows(0, 1, 2, 3, 4));
    await h.tick();
    h.next();
    await h.tick();
    expect(findBoard).not.toHaveBeenCalled();
    for (let i = 0; i < 24 * 60 + 5; i++) { now += MIN; await h.tick(); }
    expect(findBoard.mock.calls.length).toBeGreaterThan(20);
    expect(findBoard.mock.calls.length).toBeLessThan(32);
    expect(h.open(h.summaries[0].id)!.boardMissing).toBe("never");
  });

  it("names the players only the scoreboard knows, and gives the score with ours first", async () => {
    const h = make();
    h.record(match({ localSteamId: ID(1) }), rows(1, 2, 3, 4).map((r) => ({ ...r, isLocal: r.steamId === ID(1) })));
    h.next();
    now += 5 * MIN;
    findBoard.mockImplementation(async () => board);
    await h.tick();
    expect(h.summaries[0].score).toEqual([7, 13]);
    h.open(h.summaries[0].id);
    await settle();
    expect(lookup.mock.calls.flatMap(([ids]) => ids).sort()).toEqual([ID(0), ID(9)]);
    expect(h.open(h.summaries[0].id)!.now[ID(9)].row.name).toBe("n9");
  });

  it("starts anew when the file can't be read", () => {
    writeFileSync(join(dir, "history.json"), "{broken");
    expect(make().summaries).toEqual([]);
  });
});

describe("findScoreboard", () => {
  const T = Date.parse("2026-12-22T10:00:00Z");
  const line = (n: number, team: number) => ({ steam64_id: ID(n), name: `n${n}`, initial_team_number: team, total_kills: 20, total_hs_kills: 5, total_deaths: 8, total_assists: 3, dpr: 91.4, preaim: 7.25, reaction_time: 0.5938 });
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => line(n, n < 5 ? 2 : 3));
  const game = (o: Partial<LeetifyMatch> = {}): LeetifyMatch => ({ id: "g1", finished_at: new Date(T + 40 * MIN).toISOString(), map_name: "de_mirage", team_scores: [{ team_number: 2, score: 13 }, { team_number: 3, score: 4 }], stats: all, ...o });
  const past = (o: Partial<PastMatch> = {}): PastMatch => ({ id: "1", map: "de_mirage", mode: "premier", at: T, seenAt: T + 40 * MIN, localSteamId: ID(0), then: rows(0, 1, 2, 5, 6), now: {}, board: null, ...o });
  const api = (list: LeetifyMatch[] | Error, full = game()) => ({ apiKey: "k" as string | null, matches: vi.fn(async (_: string) => { if (list instanceof Error) throw list; return list; }), match: vi.fn(async (_: string) => full) });

  it("reads Leetify's match", () => {
    const b = toScoreboard(game())!;
    expect(b.scores).toEqual({ 2: 13, 3: 4 });
    expect(b.lines[0]).toEqual({ steamId: ID(0), name: "n0", team: 2, kills: 20, deaths: 8, assists: 3, adr: 91.4, hs: 25, preaim: 7.25, ttd: 593.8 });
  });

  it("takes the match of that map, time and players only", async () => {
    const strangers = game({ id: "g2", stats: all.map((s, i) => ({ ...s, steam64_id: ID(100 + i) })) });
    const wrong = [game({ map_name: "de_nuke" }), game({ finished_at: new Date(T - 2 * HOUR).toISOString() }), game({ finished_at: new Date(T + 5 * HOUR).toISOString() }), strangers];
    expect(await findScoreboard(api(wrong), past())).toBe("none");
    expect(await findScoreboard(api([...wrong, game()]), past())).toMatchObject({ scores: { 2: 13, 3: 4 } });
  });

  it("takes the right one of a party's two matches on the map, and neither when the right one isn't there", async () => {
    const party = rows(0, 1, 2, 3, 4).map((r) => ({ ...r, friend: !r.isLocal })), mine = past({ then: [...party, ...rows(5, 6, 7, 8)] });
    const later = game({ id: "g3", finished_at: new Date(T + 100 * MIN).toISOString(), team_scores: [{ team_number: 2, score: 1 }], stats: all.map((s, i) => (i < 5 ? s : { ...s, steam64_id: ID(100 + i) })) });
    expect(await findScoreboard(api([later, game()]), mine)).toMatchObject({ scores: { 2: 13 } });
    expect(await findScoreboard(api([later]), mine)).toBe("none");
  });

  it("takes a match Leetify dates by its beginning, just before we saw it, and the nearer of two with the same players", async () => {
    const began = game({ finished_at: new Date(T - 22_000).toISOString() });
    expect(await findScoreboard(api([began]), past())).toMatchObject({ scores: { 2: 13, 3: 4 } });
    const rematch = game({ id: "g4", finished_at: new Date(T + 45 * MIN).toISOString(), team_scores: [{ team_number: 2, score: 1 }] });
    expect(await findScoreboard(api([rematch, began]), past())).toMatchObject({ scores: { 2: 13 } });
  });

  it("asks for the whole match when the list has one line of it", async () => {
    const a = api([game({ stats: [all[0]] })]);
    expect(await findScoreboard(a, past())).toMatchObject({ lines: { length: 10 } });
    expect(a.match).toHaveBeenCalledWith("g1");
  });

  it("asks another player when Leetify doesn't know us, and says when it wants a key", async () => {
    const a = api([game()]);
    a.matches.mockImplementationOnce(async () => { throw new LeetifyError("not-found", "", 404); });
    const known = rows(0, 1, 2).map((r) => ({ ...r, detail: { source: "leetify" } as unknown as LobbyRow["detail"] }));
    expect(await findScoreboard(a, past({ then: known }))).toMatchObject({ lines: { length: 10 } });
    expect(await findScoreboard({ ...a, apiKey: null }, past())).toBe("key");
    expect(await findScoreboard(api(new LeetifyError("invalid-key", "", 401)), past())).toBe("key");
    await expect(findScoreboard(api(new LeetifyError("rate-limited", "", 429)), past())).rejects.toThrow();
  });
});
