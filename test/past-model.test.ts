import { describe, expect, it } from "vitest";
import { pastOf, whenText } from "../src/renderer/board/past-model";
import type { AppState, CsrepSummary, CsstSummary, LobbyRow, PastMatchView, ScoreLine } from "../src/shared/types";

const NOW = new Date(2026, 11, 22, 20, 0).getTime(), HOUR = 3_600_000;
const ID = (n: number) => String(76561198000000000n + BigInt(n));
const s = { csrep: { enabled: true, busy: true }, sitesNeedingCheck: [] } as unknown as AppState;
const row = (n: number, aim = 60, o: Partial<LobbyRow> = {}): LobbyRow => ({
  slot: n, name: `p${n}`, steamId: ID(n), side: null, isLocal: n === 0, classification: "NORMAL", totalMatches: 30, status: "ok", detail: null, reputation: null, note: null, groupId: null, groupName: null,
  csrep: { trustScore: 99, statisticalTrust: 99, accountFlagsScore: 99, anomaliesScore: 99, anomalies: [] } as unknown as CsrepSummary, csst: { aim, preaim: 9.4, reactionMs: 590, faceitLastMatch: null } as unknown as CsstSummary, ...o,
});
const line = (n: number, team: number, kills: number): ScoreLine => ({ steamId: ID(n), name: `n${n}`, team, kills, deaths: 9, assists: 2, adr: 81.6, hs: 47.2, preaim: 8.31, ttd: 588.4 });
const view = (o: Partial<PastMatchView> = {}): PastMatchView => ({
  id: "1", map: "de_mirage", mode: "premier", at: NOW - 8 * HOUR, seenAt: NOW - 7 * HOUR, localSteamId: ID(0), then: [row(0), row(1), row(2), row(3)], now: {}, board: null, checking: false, boardMissing: "soon", ...o,
});
const board = { scores: { 2: 7, 3: 13 }, lines: [line(1, 2, 10), line(2, 2, 22), line(0, 3, 15), line(9, 3, 18)] };

describe("pastOf", () => {
  it("splits the match into two teams like the scoreboard, ours first, the best on top", () => {
    const b = pastOf(view({ board, boardMissing: null, then: [row(0), row(1), row(2), row(3), row(4, 60, { via: "profile" })] }), s, NOW);
    expect(b.teams.map((t) => [t.name, t.score, t.won, t.players.map((x) => x.p.name)])).toEqual([
      ["ваша команда", 13, true, ["n9", "p0"]], ["соперники", 7, false, ["p2", "p1"]], ["нет в таблице", null, false, ["p3"]],
    ]);
    expect(b.score).toBe("13:7");
    expect(b.teams[0].players[1].game).toEqual(["15/9/2", "82", "47%", "8,3°", "588"]);
    expect(b.teams[0].players[0].usual.map((x) => x.text)).toEqual(["–", "–", "–", "–"]); // nobody has looked them up yet
  });

  it("is one list, the most suspicious first, until Leetify has the match", () => {
    const b = pastOf(view({ then: [row(1), row(2, 97)] }), s, NOW);
    expect(b.teams).toHaveLength(1);
    expect(b.teams[0].players.map((x) => x.p.name)).toEqual(["p2", "p1"]);
    expect([b.full, b.note]).toEqual([false, "Таблица счёта появится, когда матч разберёт Leetify"]);
  });

  it("says what was where a number changed, and nothing where it didn't", () => {
    const b = pastOf(view({ now: { [ID(1)]: { at: NOW, due: NOW + HOUR, row: row(1, 97) }, [ID(2)]: { at: NOW, due: NOW + HOUR, row: row(2) } } }), s, NOW);
    const [p1, p2] = ["p1", "p2"].map((n) => b.teams[0].players.find((x) => x.p.name === n)!);
    expect(p1.usual.map((x) => [x.label, x.was, x.text])).toEqual([["Доверие", null, "99"], ["Aim", "60", "97"], ["Preaim", null, "9,4°"], ["TTD", null, "590"]]);
    expect(p1.score).toEqual({ was: "0", text: String(p1.p.score) });
    expect(p1.p.facts[0]).toMatch(/^В том матче: .*0 из 100$/);
    expect([p2.score.was, p2.usual.every((x) => x.was === null)]).toEqual([null, true]);
  });

  it("doesn't leave anybody loading", () => {
    const b = pastOf(view({ then: [row(1, 60, { status: "loading", csrep: null, csst: null, classification: null })] }), s, NOW);
    expect(b.teams[0].players[0].p.show).toBe("NONE");
    expect(b.teams[0].players[0].usual.map((x) => x.text)).toEqual(["–", "–", "–", "–"]);
  });
});

it("whenText", () => {
  expect(whenText(NOW - 2 * HOUR, NOW)).toBe("сегодня, 18:00");
  expect(whenText(NOW - 22 * HOUR, NOW)).toBe("вчера, 22:00");
  expect(whenText(NOW - 72 * HOUR, NOW)).toMatch(/^19 дек.*20:00$/);
});
