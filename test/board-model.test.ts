import { describe, expect, it } from "vitest";
import { linksOf, boardOf, type Board } from "../src/renderer/board/model";
import type { AppState, CsrepSummary, LobbyRow } from "../src/shared/types";
import { BLATANT, STRONG, summary } from "./sources";

const NOW = Date.parse("2026-12-18T20:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const csrep = (trustScore: number, o: Partial<CsrepSummary> = {}): CsrepSummary =>
  ({ trustScore, statisticalTrust: 98, accountFlagsScore: 100, anomaliesScore: 99, bansCount: 0, flagsCount: 0, cs2Hours: 1830, inventoryUsd: null, anomalies: [], ...o });
const row = (n: number, o: Partial<LobbyRow> = {}): LobbyRow => ({
  slot: n, name: `p${n}`, steamId: String(76561198000000000n + BigInt(n)), side: null, isLocal: n === 0, classification: "NORMAL", totalMatches: 30, status: "ok",
  detail: null, reputation: null, csrep: csrep(99), csst: summary({ aim: 62, preaim: 9.4, reactionMs: 590, kd: 0.97, faceitLastMatch: daysAgo(12) }), note: null, groupId: null, groupName: null, ...o,
});
const state = (rows: LobbyRow[], o: { match?: AppState["match"]; csrep?: Partial<AppState["csrep"]>; check?: string[]; problem?: string } = {}): AppState => ({
  csrep: { reachable: true, enabled: true, ...o.csrep }, leetify: { fallback: { working: true, reason: null } }, sitesNeedingCheck: o.check ?? [],
  game: { source: "steam", running: true, problem: o.problem ?? null, hint: null, rosterUnavailable: false },
  match: o.match === undefined ? { map: "de_mirage", mode: "competitive", phase: "live", missing: null } : o.match, lobby: { rows, updatedAt: null, error: null },
}) as unknown as AppState;
const board = (...a: Parameters<typeof state>): Board => boardOf(state(...a), NOW);
/** The numbers of a row as they read: "Aim 62", "!" in front of a marked one. */
const read = (b: Board, name: string) => b.players.find((p) => p.name === name)!.stats.map((s) => `${s.marked ? "!" : ""}${s.label} ${s.text ?? "…"}`);

describe("boardOf", () => {
  it("lists the worst class first, the person below their equals, and those with no numbers last", () => {
    const b = board([
      row(0, { classification: "ELEVATED" }), row(1), row(2, { classification: "VERY_HIGH", csst: BLATANT }), row(3, { classification: "HIGH", csst: STRONG }),
      row(4, { classification: "INSUFFICIENT_DATA", csst: null }), row(5, { status: "loading", classification: null, csst: null, csrep: null }), row(6, { classification: "ELEVATED" }),
    ]);
    expect(b.players.map((p) => p.name)).toEqual(["p2", "p3", "p6", "p0", "p1", "p4", "p5"]);
    expect(b.players.map((p) => p.word)).toEqual(["Очень высокий", "Высокий", "Повышенный", "Повышенный", "Норма", "Мало данных", "Загружается"]);
  });

  it("puts more points first within a class, and gives none to a player without one", () => {
    const b = board([
      row(1, { classification: "HIGH", csst: STRONG }), row(2, { classification: "HIGH", csrep: csrep(60), csst: summary({ aim: 95, reactionMs: 520 }) }),
      row(3), row(4, { classification: "INSUFFICIENT_DATA", csst: null }), row(5, { status: "loading", classification: null, csst: null, csrep: null }),
    ]);
    expect(b.players.map((p) => [p.name, p.score])).toEqual([["p2", 73], ["p1", 50], ["p3", 0], ["p4", null], ["p5", null]]);
  });

  it("writes each number with its name, and marks the ones that counted", () => {
    const b = board([row(1), row(3, { classification: "HIGH", csst: { ...STRONG, preaim: 8, kd: 1.51, faceitLastMatch: daysAgo(760) } })]);
    const faceit = (o: Parameters<typeof summary>[0]) => { const s = board([row(1, { csst: summary({ aim: 62, preaim: 9.4, reactionMs: 590, ...o }) })]).players[0].stats[5]; return [s.text, s.short, s.marked]; };
    expect(faceit({ faceitElo: 2000, faceitLastMatch: daysAgo(3) })).toEqual(["2000/3 дня назад", "2000/3 дн", false]);
    expect(faceit({ faceitElo: 2000, faceitLastMatch: daysAgo(311) })).toEqual(["2000/10 месяцев назад", "2000/10 мес", true]);
    expect(faceit({ faceitElo: 2000, faceitLastMatch: daysAgo(0) })).toEqual(["2000/сегодня", "2000/сегодня", false]);
    const both = row(1, { detail: { metrics: { faceit: 9, faceitElo: 1870 } } as LobbyRow["detail"], csst: summary({ aim: 62, faceitLevel: 10, faceitElo: 2313, faceitLastMatch: daysAgo(3) }) });
    expect(board([both]).players[0].stats[5].text).toBe("2313/3 дня назад"); // Leetify's is from the last match it has seen
    expect(board([both]).players[0].facts.join()).toMatch(/FACEIT 10 \(2\D?313\)/);
    expect(faceit({ faceitElo: null, faceitLastMatch: daysAgo(3) })).toEqual(["3 дня назад", "3 дн", false]);
    expect(faceit({ faceitElo: 2000, faceitLastMatch: null })).toEqual(["2000", undefined, false]);
    expect(faceit({ faceitElo: null, faceitLastMatch: null })).toEqual(["нет", undefined, false]);
    expect(read(b, "p1")).toEqual(["Доверие 99", "Aim 62", "Preaim 9,4°", "TTD 590 мс", "K/D 0,97", "FACEIT 12 дней назад"]);
    expect(read(b, "p3")).toEqual(["Доверие 99", "!Aim 95", "Preaim 8,0°", "!TTD 440 мс", "K/D 1,51", "!FACEIT 2 года назад"]);
  });

  it("tells a number on its way from one there isn't", () => {
    const loading = row(1, { status: "loading", classification: null, csst: null, csrep: null }), queued = row(2, { csrep: null });
    expect(read(board([loading]), "p1")).toEqual(["Доверие …", "Aim …", "Preaim …", "TTD …", "K/D …", "FACEIT …"]);
    expect(read(board([queued], { csrep: { busy: true } }), "p2")[0]).toBe("Доверие …");
    expect(read(board([queued]), "p2")[0]).toBe("Доверие –");
    expect(read(board([row(3, { csst: null })]), "p3").slice(1)).toEqual(["Aim –", "Preaim –", "TTD –", "K/D –", "FACEIT –"]);
  });

  it("gives each player Steam didn't name an empty place at the end", () => {
    const b = board([row(0), row(1)], { match: { map: "de_nuke", mode: "competitive", phase: "live", missing: { count: 2, of: 9 } } });
    expect(b.players.slice(-2).map((p) => [p.name, p.show])).toEqual([["UNKNOWN", "UNKNOWN"], ["UNKNOWN", "UNKNOWN"]]);
    expect(new Set(b.players.map((p) => p.id)).size).toBe(4);
    expect(b.count).toBe("2/10");
    expect(board([row(0), row(1)]).count).toBe("2");
  });

  it("says in a word what matters about a player next to the class", () => {
    const note = (o: Partial<LobbyRow>) => board([row(1, o)]).players[0].note;
    expect(note({ csst: { ...STRONG, faceitLastMatch: daysAgo(3) } })).toBe("играл на FACEIT");
    expect(note({ csst: { ...STRONG, faceitLastMatch: daysAgo(3) }, csrep: csrep(41), classification: "HIGH" })).toBe("CSRep не доверяет"); // why they are high
    expect(note({ csst: { ...STRONG, faceitLastMatch: daysAgo(300) }, classification: "HIGH" })).toBe("давно без FACEIT");
    expect(note({ csst: { ...STRONG, faceitLastMatch: daysAgo(3) }, csrep: csrep(95, { statisticalTrust: 60 }), classification: "ELEVATED" })).toBe("низкая статистика CSRep");
    expect(note({ csst: STRONG, classification: "HIGH" })).toBe("не играет на FACEIT");
    expect(note({ csst: STRONG, csrep: csrep(41, { anomalies: [{ name: "Medal Boosting", impact: "High" }, { name: "Lobby Quality", impact: "No" }] }) })).toBe("буст медалей");
    expect(note({ met: { times: 2, last: NOW - 5 * 86_400_000 } })).toBe("встречал 2 раза");
    expect(note({})).toBe("");
  });

  it("puts the rest in the facts, bans among them, without a colour", () => {
    const p = board([row(1, {
      met: { times: 2, last: NOW - 5 * 86_400_000 }, csrep: csrep(99, { bansCount: 1, anomalies: [{ name: "Medal Boosting", impact: "High" }] }),
      csst: summary({ aim: 62, premier: 11200, faceitLevel: 5, faceitElo: 1087 }),
    })]).players[0];
    expect(p.show).toBe("NORMAL");
    expect(p.facts).toEqual(["Буст медалей, влияние высокое", "Встречал 2 раза, последний 5 дней назад", "Premier 11\u202f200, FACEIT 5 (1\u202f087), 1\u202f830 ч в CS2", "Банов по CSRep: 1"]);
  });

  it("says why there is no CSRep, when it knows", () => {
    const facts = (o: Parameters<typeof state>[1]) => board([row(1, { csrep: null, csst: null })], o).players[0].facts;
    expect(facts({ csrep: { enabled: false } })).toEqual(["CSRep выключен в настройках"]);
    expect(facts({ check: ["csrep.gg"] })).toEqual(["CSRep ждёт проверку Cloudflare"]);
    expect(facts({ csrep: { busy: true } })[0]).toMatch(/^CSRep в очереди/);
    expect(facts({})).toEqual([]);
  });

  it("tags the person, friends, and who plays together", () => {
    const b = board([row(0), row(1, { friend: true, groupId: "b" }), row(2, { groupId: "a" }), row(3, { groupId: "b" }), row(4, { groupId: "a" }), row(5, { groupId: "alone" }), row(6, { via: "manual" })]);
    const of = (name: string) => b.players.find((p) => p.name === name)!;
    expect(["p0", "p1", "p2", "p3", "p4", "p5"].map((n) => of(n).tags)).toEqual([["вы"], ["друг", "пати"], ["пати"], ["пати"], ["пати"], []]);
    expect(["p0", "p1", "p2", "p5"].map((n) => of(n).mates.map((m) => m.name))).toEqual([[], ["p3"], ["p4"], []]);
    expect(of("p1").mates[0].id).toBe(of("p3").id);
  });

  it("sums the lobby up", () => {
    expect(board([row(0, { classification: "HIGH" }), row(1)]).sum).toBe("Все играют обычно"); // not counting the person
    expect(board([row(1, { classification: "VERY_HIGH" }), row(2, { classification: "HIGH" }), row(3)]).sum).toBe("Подозрительных: 2");
    expect(board([row(1, { classification: "ELEVATED" }), row(2)]).sum).toBe("Повышенных: 1");
    const failed = (n: number) => row(n, { status: "error", classification: null, csst: null, csrep: null });
    expect(board([failed(1), failed(2)]).sum).toBe("Данных нет"); // no site answered: nobody is known to play normally
    expect(board([row(1), row(2, { status: "loading", classification: null })]).sum).toBe("Проверено 1/2");
    expect(board([row(1, { classification: "VERY_HIGH" }), row(2, { status: "loading", classification: null })]).sum).toBe("Подозрительных: 1");
  });

  it("says below what needs the person, before anything else", () => {
    expect(board([row(1)]).hint).toMatch(/Нажмите на игрока/);
    expect(board([row(1, { csrep: null })], { csrep: { busy: true } }).hint).toMatch(/не всех сразу/);
    expect(board([row(1)], { check: ["csrep.gg"] }).hint).toMatch(/csrep\.gg.*проверк/);
    expect(board([row(1)], { check: ["csrep.gg"], problem: "Steam не запущен" }).hint).toBe("Steam не запущен");
  });

  it("shows players checked by hand with no match on", () => {
    const b = board([row(3, { via: "manual" })], { match: null });
    expect([b.map, b.mode, b.players.length]).toEqual(["Проверенные", "", 1]);
    expect(board([], { match: null }).map).toBe("Матча нет");
  });
});

describe("linksOf", () => {
  const list = board([row(0), row(1, { groupId: "a" }), row(2), row(3, { groupId: "a" }), row(4, { groupId: "a" }), row(5, { groupId: "b" })]).players;
  const of = (name: string) => { const l = linksOf(list, list.find((p) => p.name === name)!.id); return list.map((p) => l[p.id] ?? "").join(","); };

  it("joins a party from its first player to its last, past whoever is between", () => {
    expect(list.map((p) => p.name)).toEqual(["p1", "p2", "p3", "p4", "p5", "p0"]);
    expect(of("p3")).toBe("top,pass,mid,end,,");
    expect([of("p2"), of("p5")]).toEqual([",,,,,", ",,,,,"]); // alone
    expect(linksOf(list, null)).toEqual({});
  });
});
