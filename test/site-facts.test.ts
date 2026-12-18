import { describe, expect, it } from "vitest";
import { hoursText, plural, trustTone } from "../src/renderer/site-facts";
import type { CsstSummary } from "../src/shared/types";

const CSST: CsstSummary = {
  name: "x", premier: 18500, premierPeak: 19000, faceitElo: 2100, faceitLevel: 8, faceitMatches: 900, faceitWinrate: 52,
  faceitKd: 1.1, faceitHsPct: 45, faceitAdr: 80, faceitLastMatch: null, steamCreatedAt: "2015-03-01T00:00:00+00:00",
  xpLevel: 40, commendations: 120, country: "DE", aim: 70, preaim: 9, reactionMs: 520, leetifyRating: 1.2, hsKills: 40,
};


describe("plural (Russian)", () => {
  it("picks the right form of the noun", () => {
    const forms = ["бан", "бана", "банов"] as const;
    expect(plural(1, forms)).toBe("бан");
    expect(plural(2, forms)).toBe("бана");
    expect(plural(5, forms)).toBe("банов");
    expect(plural(11, forms)).toBe("банов");
    expect(plural(21, forms)).toBe("бан");
    expect(plural(24, forms)).toBe("бана");
    expect(plural(112, forms)).toBe("банов");
  });
});

describe("trustTone", () => {
  it("is good from 80, warn from 50, bad below", () => {
    expect(trustTone(95)).toBe("good");
    expect(trustTone(80)).toBe("good");
    expect(trustTone(79)).toBe("warn");
    expect(trustTone(50)).toBe("warn");
    expect(trustTone(49)).toBe("bad");
  });
});

describe("hoursText", () => {
  it("rounds and groups thousands with a narrow space", () => {
    expect(hoursText(1383.4)).toBe("1 383 ч");
    expect(hoursText(42)).toBe("42 ч");
  });
});

describe("metText", () => {
  it("says how often and when a player was met before", async () => {
    const { metText } = await import("../src/renderer/parts");
    const now = Date.parse("2026-12-18T20:00:00Z"), daysAgo = (n: number) => now - n * 86_400_000;
    expect(metText({ times: 1, last: daysAgo(5) }, now)).toBe("встречал 1 раз, 5 дней назад");
    expect(metText({ times: 2, last: daysAgo(1) }, now)).toBe("встречал 2 раза, последний вчера");
    expect(metText({ times: 5, last: daysAgo(90) }, now)).toBe("встречал 5 раз, последний 3 месяца назад");
  });
});

describe("anomalies", () => {
  it("names CSRep's checks and impacts in Russian", async () => {
    const { anomalyText } = await import("../src/renderer/site-facts");
    expect(anomalyText({ name: "Match Manipulation", impact: "High" })).toBe("Манипуляция матчами: высокое");
    expect(anomalyText({ name: "Skill-group Expectations", impact: "Low" })).toBe("Не по рангу: низкое");
    expect(anomalyText({ name: "Something New", impact: "Medium" })).toBe("Something New: среднее");
  });

  it("keeps only the checks that found something", async () => {
    const { notableAnomalies } = await import("../src/renderer/site-facts");
    expect(notableAnomalies([{ name: "Lobby Quality", impact: "No" }, { name: "Medal Boosting", impact: "Low" }])).toEqual([{ name: "Medal Boosting", impact: "Low" }]);
    expect(notableAnomalies(undefined)).toEqual([]);
  });
});

describe("scoreTone", () => {
  it("colours CSRep's 0-100 scores like the trust score", async () => {
    const { scoreTone } = await import("../src/renderer/site-facts");
    expect(scoreTone(99)).toBe("good");
    expect(scoreTone(60)).toBe("warn");
    expect(scoreTone(20)).toBe("bad");
    expect(scoreTone(null)).toBe("neutral");
  });
});

describe("csstLine", () => {
  it("is aim, preaim, time to damage and K/D, with a dash for what's missing", async () => {
    const { csstLine } = await import("../src/renderer/site-facts");
    expect(csstLine({ ...CSST, aim: 96.6, preaim: 7.62, reactionMs: 461, kd: 1.35 })).toEqual([
      { label: "Aim", value: "96.6" },
      { label: "Preaim", value: "7.6°" },
      { label: "TTD", value: "461 мс" },
      { label: "K/D", value: "1.35" },
    ]);
    expect(csstLine({ ...CSST, aim: null, preaim: null, reactionMs: null, kd: null, faceitKd: 1.1 }).map((x) => x.value)).toEqual(["–", "–", "–", "1.10"]);
  });
});
