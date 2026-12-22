import { describe, expect, it } from "vitest";
import { agoDays } from "../src/shared/ago";
import { verdictOf } from "../src/shared/verdict";
import type { CsrepSummary, CsstSummary, PlayerDetail } from "../src/shared/types";

const NOW = Date.parse("2026-12-18T20:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
/** csst.at's page of an ordinary player. */
const csst = (o: Partial<CsstSummary> = {}): CsstSummary => ({
  name: "p", premier: null, premierPeak: null, faceitElo: null, faceitLevel: null, faceitMatches: null, faceitWinrate: null, faceitKd: null,
  faceitHsPct: null, faceitAdr: null, faceitLastMatch: null, steamCreatedAt: null, xpLevel: null, commendations: null, country: null,
  kd: 1, aim: 62, preaim: 9.4, reactionMs: 590, leetifyRating: null, hsKills: null, tones: {}, ...o,
});
/** Aim 95 and a time to damage csst.at shows in orange. */
const strong = (o: Partial<CsstSummary> = {}) => csst({ aim: 95, reactionMs: 440, tones: { reaction: "orange" }, ...o });
const csrep = (trustScore: number | null, o: Partial<CsrepSummary> = {}): CsrepSummary =>
  ({ trustScore, bansCount: 0, flagsCount: 0, cs2Hours: null, inventoryUsd: null, statisticalTrust: 98, ...o });
const judge = (c: CsstSummary | null, r: CsrepSummary | null = csrep(99), detail: PlayerDetail | null = null) => verdictOf({ csst: c, csrep: r, detail }, NOW);
const cls = (...a: Parameters<typeof judge>) => judge(...a).classification;

describe("verdictOf", () => {
  it("has nothing against ordinary numbers, FACEIT or not", () => {
    expect(cls(csst())).toBe("NORMAL");
    expect(cls(csst({ faceitLastMatch: daysAgo(900) }))).toBe("NORMAL");
  });

  it("marks a FACEIT match long ago with ordinary numbers too, without raising the class", () => {
    const v = judge(csst({ faceitLastMatch: daysAgo(311) }));
    expect([v.classification, v.marks.faceit]).toEqual(["NORMAL", true]);
    expect(v.steps).toEqual([
      { tone: "ok", text: "Цифры обычные" },
      { tone: "bad", text: "Давно не играл на FACEIT: последний матч 10 месяцев назад" },
      { tone: "ok", text: "CSRep не против: 99 из 100" },
    ]);
    for (const quiet of [{ faceitLastMatch: daysAgo(134) }, { faceitLastMatch: null }, { faceitPending: true }]) expect(judge(csst(quiet)).marks.faceit).toBe(false);
    const none = judge(csst({ aim: null, preaim: null, reactionMs: null, faceitLastMatch: daysAgo(400) }));
    expect([none.classification, none.marks.faceit]).toEqual(["INSUFFICIENT_DATA", true]);
  });

  it("takes strong numbers to be both: aim around 93 and a time to damage csst.at shows in orange", () => {
    expect(cls(csst({ aim: 85, reactionMs: 430, tones: { reaction: "orange" } }))).toBe("NORMAL");
    expect(cls(strong({ aim: 92.6 }))).toBe("HIGH"); // shown as 93
    expect(cls(strong({ aim: 92.4 }))).toBe("NORMAL");
  });

  it("raises an eyebrow at a high aim alone, unless FACEIT explains it", () => {
    // A player of 2026-12-21: never on FACEIT, trusted by CSRep, preaim in orange, an ordinary time to damage.
    const seen = csst({ aim: 95.1, preaim: 6.55, reactionMs: 453, tones: { preaim: "orange" } });
    expect(cls(seen, csrep(96))).toBe("ELEVATED");
    expect(judge(seen, csrep(96)).steps).toEqual([
      { tone: "bad", text: "Aim 95, TTD 453 мс: высокий aim при обычном TTD", points: 20 },
      { tone: "bad", text: "На FACEIT не играет" },
      { tone: "ok", text: "CSRep не против: 96 из 100" },
    ]);
    expect(judge(seen, csrep(96)).marks).toEqual({ aim: true, preaim: false, ttd: false, trust: false, faceit: true });
    expect(cls({ ...seen, faceitLastMatch: daysAgo(5) })).toBe("NORMAL");
    expect(cls({ ...seen, faceitLastMatch: daysAgo(134) })).toBe("NORMAL");
    expect(cls({ ...seen, faceitLastMatch: daysAgo(135) })).toBe("ELEVATED");
    expect(cls({ ...seen, aim: 92.4 })).toBe("NORMAL");
    expect(cls(seen, csrep(60))).toBe("HIGH"); // red stays for strong numbers
  });

  it("tells a CSRep page without a score from no answer at all", () => {
    expect(judge(csst(), csrep(null, { statisticalTrust: null })).steps.at(-1)?.text).toBe("CSRep ещё не поставил оценку");
    expect(judge(csst(), null).steps.at(-1)?.text).toBe("CSRep ещё не ответил");
  });

  it("goes by csst.at's own colour, wherever it draws the line, and by fixed lines when it gives none", () => {
    expect(cls(strong({ reactionMs: 470, tones: { reaction: "orange" } }))).toBe("HIGH");
    expect(cls(strong({ reactionMs: 430, tones: {} }))).toBe("HIGH");
    expect(cls(strong({ reactionMs: 430, tones: undefined }))).toBe("HIGH");
    expect(cls(strong({ reactionMs: 448, tones: {} }))).toBe("ELEVATED");
    expect(cls(csst({ reactionMs: 350 }))).toBe("VERY_HIGH");
    expect(cls(csst({ preaim: 6.1 }))).toBe("VERY_HIGH");
    expect(cls(csst({ preaim: 6.1, tones: { preaim: "orange" } }))).toBe("NORMAL"); // the site did colour it
  });

  it("is fine with strong numbers of somebody who played FACEIT in the last four months, as shown", () => {
    expect([agoDays(134), agoDays(135)]).toEqual(["4 месяца назад", "5 месяцев назад"]);
    for (const d of [0, 15, 60, 134]) {
      const v = judge(strong({ faceitLastMatch: daysAgo(d) }));
      expect([v.classification, v.marks.faceit, v.explained]).toEqual(["NORMAL", false, true]);
    }
    const late = judge(strong({ faceitLastMatch: daysAgo(135) }));
    expect([late.classification, late.marks.faceit, late.explained]).toEqual(["HIGH", true, false]);
    expect(cls(strong({ faceitLastMatch: null }))).toBe("HIGH");
  });

  it("is the worst class when CSRep doesn't trust them either", () => {
    expect(cls(strong(), csrep(79))).toBe("VERY_HIGH");
    expect(cls(strong(), csrep(95, { statisticalTrust: 60 }))).toBe("VERY_HIGH");
    expect(cls(strong(), csrep(80, { statisticalTrust: 80 }))).toBe("HIGH");
    expect(cls(strong(), null)).toBe("HIGH"); // CSRep hasn't answered: not yet
  });

  it("is the worst class for numbers csst.at shows in red, CSRep or not, unless FACEIT explains them", () => {
    const red = csst({ aim: 88, reactionMs: 350, tones: { reaction: "red" } });
    expect(cls(red, null)).toBe("VERY_HIGH");
    expect(cls(csst({ preaim: 5.6, tones: { preaim: "red" } }), csrep(100))).toBe("VERY_HIGH");
    expect(cls({ ...red, faceitLastMatch: daysAgo(2) })).toBe("NORMAL");
  });

  it("is high for a low CSRep trust alone, whatever the numbers and FACEIT say", () => {
    // A player of 2026-12-21: ordinary numbers, trust 68.
    expect(cls(csst({ aim: 91.8, reactionMs: 520, faceitLastMatch: daysAgo(510) }), csrep(68, { statisticalTrust: 71 }))).toBe("HIGH");
    expect(cls(csst(), csrep(79))).toBe("HIGH");
    expect(cls(csst(), csrep(80))).toBe("NORMAL");
    expect(cls(strong({ faceitLastMatch: daysAgo(1) }), csrep(60))).toBe("HIGH");
  });

  it("only raises an eyebrow when CSRep trusts the player but not the statistics", () => {
    expect(cls(csst(), csrep(90, { statisticalTrust: 60 }))).toBe("ELEVATED");
    expect(cls(strong({ faceitLastMatch: daysAgo(1) }), csrep(90, { statisticalTrust: 60 }))).toBe("ELEVATED");
  });

  it("adds up points, 100 at most, and takes the class from them", () => {
    const score = (...a: Parameters<typeof judge>) => judge(...a).score, stats = csrep(90, { statisticalTrust: 60 });
    const aim = csst({ aim: 95 }), red = strong({ reactionMs: 350, tones: { reaction: "red" } }), recent = { faceitLastMatch: daysAgo(3) };
    expect([csst(), aim, strong(), red].map((c) => score(c))).toEqual([0, 20, 45, 70]);
    expect([csst(), aim, strong(), red].map((c) => score(c, stats))).toEqual([25, 45, 70, 95]);
    expect([csst(), aim, strong(), red].map((c) => score(c, csrep(41, { statisticalTrust: 41 })))).toEqual([45, 65, 90, 100]);
    expect([aim, strong(), red].map((c) => score({ ...c, ...recent }))).toEqual([0, 0, 0]);
    expect([aim, strong(), red].map((c) => score({ ...c, faceitPending: true }))).toEqual([20, 20, 20]);
    expect([cls(aim, stats), cls(aim, csrep(41))]).toEqual(["HIGH", "HIGH"]);
  });

  it("doesn't count a ban", () => {
    const banned = { bans: [{ platform: "faceit", nickname: null, bannedSince: "2026-01-01" }] } as PlayerDetail;
    expect(cls(csst(), csrep(99, { bansCount: 2 }), banned)).toBe("NORMAL");
  });

  it("doesn't say somebody is off FACEIT before csst.at has said so", () => {
    expect(cls(strong({ faceitPending: true }))).toBe("ELEVATED");
    expect(cls(strong({ faceitPending: true }), csrep(50))).toBe("HIGH"); // red waits for FACEIT, the low trust doesn't
    const leetify = { metrics: { aim: 96, reactionMs: 430, preaim: 8 } } as PlayerDetail;
    expect(cls(null, csrep(99), leetify)).toBe("ELEVATED"); // csst.at is down: Leetify's numbers, nothing on FACEIT
    expect(judge(null, csrep(99), leetify).steps.map((s) => s.text).join()).toMatch(/FACEIT/);
  });

  it("uses Leetify's numbers, by where csst.at draws its lines, when csst.at has none", () => {
    const metrics = { aim: 96, reactionMs: 430, preaim: 8 };
    const off = csst({ aim: null, preaim: null, reactionMs: null, faceitLastMatch: daysAgo(400), tones: {} });
    expect(cls(off, csrep(99), { metrics } as PlayerDetail)).toBe("HIGH");
    expect(cls(off, csrep(99), { metrics: { ...metrics, reactionMs: 355 } } as PlayerDetail)).toBe("VERY_HIGH");
    expect(cls(off, csrep(99), { metrics: { ...metrics, reactionMs: 480 } } as PlayerDetail)).toBe("ELEVATED");
  });

  it("is too little to say without any numbers, unless CSRep objects", () => {
    expect(cls(null, null)).toBe("INSUFFICIENT_DATA");
    expect(cls(csst({ aim: null, preaim: null, reactionMs: null }), csrep(100))).toBe("INSUFFICIENT_DATA");
    expect(cls(null, csrep(40))).toBe("HIGH");
  });

  it("says what it went by, step by step, and marks the numbers that counted", () => {
    const v = judge(strong({ faceitLastMatch: daysAgo(760) }), csrep(41));
    expect(v.steps).toEqual([
      { tone: "bad", text: "Aim 95, TTD 440 мс: сильные цифры", points: 45 },
      { tone: "bad", text: "Давно не играл на FACEIT: последний матч 2 года назад" },
      { tone: "bad", text: "CSRep не доверяет: 41 из 100", points: 45 },
    ]);
    expect(v.marks).toEqual({ aim: true, preaim: false, ttd: true, trust: true, faceit: true });
    expect(judge(strong({ faceitLastMatch: daysAgo(3) })).steps).toEqual([
      { tone: "bad", text: "Aim 95, TTD 440 мс: сильные цифры" },
      { tone: "ok", text: "Играл на FACEIT: последний матч 3 дня назад" },
      { tone: "ok", text: "CSRep не против: 99 из 100" },
    ]);
  });
});
