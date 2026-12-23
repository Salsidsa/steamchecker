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

describe("what CSRep has against a player", () => {
  const convicted = (days: number | null) => csrep(7, { statisticalTrust: 91, convicted: { at: days === null ? null : daysAgo(days) } });
  const ban = (o: Partial<{ reason: string; cheating: boolean }> = {}) => ({ reason: "Smurfing", cheating: false, ...o });

  it("puts a player convicted for a match of the last two months at the top, siren and all", () => {
    expect(judge(csst(), convicted(61))).toMatchObject({ classification: "VERY_HIGH", score: 70, doubt: "trust" });
    expect(judge(csst(), convicted(61)).steps.at(-1)).toEqual({ tone: "bad", text: "CSRep: признан читером, матч 2 месяца назад", points: 70 });
    expect(cls(csst({ faceitElo: 2000 }), convicted(5))).toBe("VERY_HIGH"); // csst.at has no date and won't have
    expect(cls(csst(), { ...convicted(5), trustScore: 95 })).toBe("VERY_HIGH");
  });

  it("leaves one at HIGH for an old match, an unknown date, fresh FACEIT, or while FACEIT isn't known yet", () => {
    expect(judge(csst(), convicted(62))).toMatchObject({ classification: "HIGH", score: 45 });
    const undated = judge(csst(), convicted(null));
    expect([undated.classification, undated.steps.at(-1)!.text]).toEqual(["HIGH", "CSRep: признан читером, не удалось узнать дату"]);
    expect(cls(csst({ faceitLastMatch: daysAgo(13) }), convicted(5))).toBe("HIGH");
    expect(cls(csst({ faceitLastMatch: daysAgo(14) }), convicted(5))).toBe("VERY_HIGH");
    expect(cls(csst({ faceitPending: true }), convicted(5))).toBe("HIGH");
    expect(cls(null, convicted(5))).toBe("HIGH");
  });

  it("takes a statistical trust up to 85 with a coloured number for HIGH, and less seriously without one", () => {
    const stats = (statisticalTrust: number, coloured: string[]) => csrep(85, { statisticalTrust, coloured });
    expect(judge(csst(), stats(85, ["Reaction Time"]))).toMatchObject({ classification: "HIGH", score: 45 });
    expect(cls(csst({ faceitLastMatch: daysAgo(1) }), stats(83, ["Head Accuracy"]))).toBe("HIGH");
    expect(cls(csst(), stats(86, ["Reaction Time"]))).toBe("NORMAL");
    expect(cls(csst(), stats(83, []))).toBe("NORMAL");
    expect(cls(csst(), stats(79, []))).toBe("ELEVATED");
  });

  it("weighs a FACEIT ban by its reason, and counts only the heaviest of several", () => {
    expect(judge(csst(), csrep(74, { faceitBan: ban() }))).toMatchObject({ classification: "NORMAL", score: 10, doubt: null });
    expect(judge(csst(), csrep(74, { faceitBan: ban() })).steps.at(-1)!.text).toBe("Бан FACEIT: смурфинг");
    expect(judge(csst(), csrep(99, { faceitBan: ban({ reason: "cheating", cheating: true }) }))).toMatchObject({ classification: "HIGH", score: 45 });
    expect(judge(csst(), csrep(74, { faceitBan: ban(), statisticalTrust: 80, coloured: ["Reaction Time"] })).score).toBe(46);
    // The ban doesn't explain a trust the anomalies pull down as well.
    expect(cls(csst(), csrep(60, { faceitBan: ban(), anomaliesScore: 50 }))).toBe("HIGH");
    expect(judge(csst(), csrep(74, { faceitBan: null })).steps.at(-1)!.text).toBe("CSRep не доверяет: 74 из 100");
  });
});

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
      { tone: "bad", text: "Последний матч на FACEIT 10 месяцев назад" },
      { tone: "ok", text: "CSRep не против: 99 из 100" },
    ]);
    for (const quiet of [{ faceitLastMatch: daysAgo(134) }, { faceitLastMatch: null }, { faceitPending: true }]) expect(judge(csst(quiet)).marks.faceit).toBe(false);
    const none = judge(csst({ aim: null, preaim: null, reactionMs: null, faceitLastMatch: daysAgo(400) }));
    expect([none.classification, none.marks.faceit]).toEqual(["INSUFFICIENT_DATA", true]);
  });

  it("leaves numbers worth HIGH at ELEVATED when the last FACEIT match is two weeks to four months old", () => {
    // A player of 2026-12-22: FACEIT level 10, last there on 1 September.
    const seen = csst({ aim: 94.7, preaim: 5.93, reactionMs: 566, tones: { preaim: "red" }, faceitLevel: 10, faceitLastMatch: daysAgo(108) });
    const v = judge(seen);
    expect([v.classification, v.score, v.explained]).toEqual(["ELEVATED", 20, false]);
    expect(v.steps[1]).toMatchObject({ tone: "plain" });
    expect(judge(seen, csrep(60)).score).toBe(20 + judge(csst(), csrep(60)).score);
    // Numbers that would only be ELEVATED are still explained in full.
    expect(judge(csst({ aim: 95, faceitLastMatch: daysAgo(108) })).score).toBe(0);
  });

  it("takes an aim around 93 with a time to damage csst.at shows in orange for high", () => {
    expect(cls(csst({ aim: 85, reactionMs: 430, tones: { reaction: "orange" } }))).toBe("ELEVATED");
    expect(cls(strong({ aim: 92.6 }))).toBe("HIGH"); // shown as 93
    expect(cls(strong({ aim: 92.4 }))).toBe("ELEVATED"); // just under: a little less, not nothing
  });

  it("raises an eyebrow at a high aim alone, and adds up numbers that are each nearly there, unless FACEIT explains them", () => {
    expect(cls(csst({ aim: 95 }))).toBe("ELEVATED");
    // A player of 2026-12-21: never on FACEIT, trusted by CSRep, preaim in orange, an ordinary time to damage.
    const seen = csst({ aim: 95.1, preaim: 6.55, reactionMs: 453, tones: { preaim: "orange" } });
    expect(cls(seen, csrep(96))).toBe("HIGH");
    expect(judge(seen, csrep(96)).steps).toEqual([
      { tone: "bad", text: "Aim 95 (+23), TTD 453 мс (+22), preaim 6,5° (+20): сильные цифры", points: 65 },
      { tone: "bad", text: "На FACEIT не играет" },
      { tone: "ok", text: "CSRep не против: 96 из 100" },
    ]);
    expect(judge(seen, csrep(96)).marks).toEqual({ aim: true, preaim: false, ttd: false, trust: false, faceit: true });
    expect(cls({ ...seen, faceitLastMatch: daysAgo(5) })).toBe("NORMAL");
    expect(cls({ ...seen, faceitLastMatch: daysAgo(13) })).toBe("NORMAL");
    expect(cls({ ...seen, faceitLastMatch: daysAgo(14) })).toBe("ELEVATED");
    expect(cls({ ...seen, faceitLastMatch: daysAgo(134) })).toBe("ELEVATED");
    expect(cls({ ...seen, faceitLastMatch: daysAgo(135) })).toBe("HIGH");
  });

  it("tells a CSRep page without a score from no answer at all", () => {
    expect(judge(csst(), csrep(null, { statisticalTrust: null })).steps.at(-1)?.text).toBe("CSRep ещё не поставил оценку");
    expect(judge(csst(), null).steps.at(-1)?.text).toBe("CSRep ещё не ответил");
  });

  it("goes by csst.at's own colour, wherever it draws the line, and by fixed lines when it gives none", () => {
    expect(cls(strong({ reactionMs: 470, tones: { reaction: "orange" } }))).toBe("HIGH");
    expect(cls(strong({ reactionMs: 430, tones: {} }))).toBe("HIGH");
    expect(cls(strong({ reactionMs: 430, tones: undefined }))).toBe("HIGH");
    expect(cls(strong({ reactionMs: 520, tones: {} }))).toBe("ELEVATED");
    expect(cls(csst({ reactionMs: 350 }))).toBe("HIGH");
    expect(judge(csst({ aim: 95, tones: { aim: "red" } })).score).toBe(45);
  });

  it("is fine with strong numbers of somebody who played FACEIT in the last two weeks, and only half fine up to four months, as shown", () => {
    expect([agoDays(134), agoDays(135)]).toEqual(["4 месяца назад", "5 месяцев назад"]);
    for (const d of [0, 5, 13]) {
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

  it("is the worst class for several numbers beyond professionals, CSRep or not, unless FACEIT explains them", () => {
    const red = csst({ aim: 95, reactionMs: 350, tones: { reaction: "red" } });
    expect(cls(red, null)).toBe("VERY_HIGH");
    // One such number among ordinary ones isn't enough: a player of 2026-12-22, preaim 6.4 with aim 81 and TTD 580.
    expect(cls(csst({ aim: 81.3, preaim: 6.37, reactionMs: 580, tones: { preaim: "red" } }), csrep(82, { statisticalTrust: 79 }))).toBe("HIGH");
    // But anything red on csst.at is high at least: another of that day, never on FACEIT.
    const preaim = judge(csst({ aim: 81.1, preaim: 6.26, reactionMs: 570, tones: { preaim: "red" } }), csrep(100));
    expect([preaim.classification, preaim.score]).toEqual(["HIGH", 45]);
    expect(preaim.steps[0]).toEqual({ tone: "bad", text: "preaim 6,3°: есть запредельная цифра", points: 45 });
    expect(cls(csst({ aim: 90, tones: { aim: "red" } }))).toBe("HIGH");
    expect(cls(csst({ preaim: 6.26 }))).toBe("HIGH"); // not coloured, though it would be
    expect(cls(csst({ preaim: 6.26, tones: { preaim: "orange" } }))).toBe("ELEVATED");
    expect(cls(csst({ preaim: 6.26, tones: { preaim: "red" }, faceitLastMatch: daysAgo(30) }))).toBe("ELEVATED");
    expect(cls(csst({ preaim: 6.26, tones: { preaim: "red" }, faceitPending: true }))).toBe("ELEVATED");
    expect(cls(csst({ aim: 40, reactionMs: 360, tones: { reaction: "red" } }))).toBe("HIGH");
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

  it("adds up points, 100 at most: small differences are small, worse is always more", () => {
    const score = (...a: Parameters<typeof judge>) => judge(...a).score;
    const aim = csst({ aim: 95 }), red = strong({ reactionMs: 350 }), recent = { faceitLastMatch: daysAgo(3) };
    expect([csst(), aim, strong(), red].map((c) => score(c))).toEqual([0, 23, 50, 75]);
    expect([aim, strong(), red].map((c) => score({ ...c, ...recent }))).toEqual([0, 0, 0]);
    expect([aim, strong(), red].map((c) => score({ ...c, faceitPending: true }))).toEqual([20, 20, 20]);
    expect(score(csst({ aim: 100, preaim: 3, reactionMs: 290 }), csrep(5))).toBe(100);
    const rising = (scores: number[], step: number) => scores.slice(1).forEach((s, i) => { expect(s).toBeGreaterThanOrEqual(scores[i]); expect(s - scores[i]).toBeLessThanOrEqual(step); });
    rising(Array.from({ length: 41 }, (_, i) => score(csst({ aim: 60 + i }))), 3);
    rising(Array.from({ length: 351 }, (_, i) => score(csst({ reactionMs: 600 - i }))), 1);
    rising(Array.from({ length: 81 }, (_, i) => score(csst({ preaim: 10 - i / 10, tones: { preaim: "orange" } }))), 2);
    rising(Array.from({ length: 80 }, (_, i) => score(csst(), csrep(79 - i))), 1);
    expect([score(csst(), csrep(79)), score(csst(), csrep(0)), score(csst(), csrep(99, { statisticalTrust: 0 }))]).toEqual([45, 65, 40]);
  });

  it("gives less for numbers of a few matches, and nothing for a number that isn't there", () => {
    // A player of 2026-12-22: five matches, so csst.at gave the numbers no colour.
    const few = csst({ aim: 91, preaim: 3.83, reactionMs: 376 }), of = (totalMatches: number) => ({ metrics: { totalMatches } }) as PlayerDetail;
    expect([5, 10, 30].map((n) => judge(few, null, of(n)).score)).toEqual([50, 100, 100]);
    expect(judge(few, null, of(5)).steps[0]).toEqual({ tone: "bad", text: "Aim 91, TTD 376 мс, preaim 3,8°: мало матчей (5), баллов меньше", points: 50 });
    const zero = judge(csst({ aim: 0, preaim: 0, reactionMs: 0 }));
    expect([zero.score, zero.classification]).toEqual([0, "INSUFFICIENT_DATA"]);
  });

  it("doesn't say somebody with a FACEIT rating but no date never played there", () => {
    const v = judge(strong({ faceitElo: 2400 }));
    expect([v.classification, v.steps[1].text]).toEqual(["ELEVATED", "Когда играл на FACEIT, неизвестно"]);
    expect(cls(strong({ faceitPending: true }), csrep(95, { statisticalTrust: 60 }))).toBe("ELEVATED"); // no alarm before FACEIT is known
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
    // The same number, whichever site it came from: as shown.
    expect(judge(off, csrep(99), { metrics: { ...metrics, reactionMs: 447.4 } } as PlayerDetail).score).toBe(judge(csst({ aim: 96, preaim: 8, reactionMs: 447 })).score);
  });

  it("is too little to say without any numbers, unless CSRep objects", () => {
    expect(cls(null, null)).toBe("INSUFFICIENT_DATA");
    expect(cls(csst({ aim: null, preaim: null, reactionMs: null }), csrep(100))).toBe("INSUFFICIENT_DATA");
    expect(cls(null, csrep(40))).toBe("HIGH");
  });

  it("says what it went by, step by step, and marks the numbers that counted", () => {
    const v = judge(strong({ faceitLastMatch: daysAgo(760) }), csrep(41));
    expect(v.steps).toEqual([
      { tone: "bad", text: "Aim 95 (+23), TTD 440 мс (+27): сильные цифры", points: 50 },
      { tone: "bad", text: "Последний матч на FACEIT 2 года назад" },
      { tone: "bad", text: "CSRep не доверяет: 41 из 100", points: 55 },
    ]);
    expect(v.marks).toEqual({ aim: true, preaim: false, ttd: true, trust: true, faceit: true });
    expect(judge(strong({ faceitLastMatch: daysAgo(3) })).steps).toEqual([
      { tone: "bad", text: "Aim 95, TTD 440 мс: сильные цифры" },
      { tone: "ok", text: "Играл на FACEIT: последний матч 3 дня назад" },
      { tone: "ok", text: "CSRep не против: 99 из 100" },
    ]);
  });
});
