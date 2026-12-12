import { describe, expect, it } from "vitest";
import { accountAge, csrepChips, csstChips, hoursText, plural, trustTone } from "../src/renderer/site-facts";
import type { CsrepSummary, CsstSummary } from "../src/shared/types";

const NOW = Date.parse("2026-12-12T12:00:00Z");

const CSST: CsstSummary = {
  name: "x", premier: 18500, premierPeak: 19000, faceitElo: 2100, faceitLevel: 8, faceitMatches: 900, faceitWinrate: 52,
  faceitKd: 1.1, faceitHsPct: 45, faceitAdr: 80, faceitLastMatch: null, steamCreatedAt: "2015-03-01T00:00:00+00:00",
  xpLevel: 40, commendations: 120, country: "DE", aim: 70, preaim: 9, reactionMs: 520, leetifyRating: 1.2, hsKills: 40,
};

const CSREP: CsrepSummary = { trustScore: 92, bansCount: 0, flagsCount: 0, cs2Hours: 1383.4, inventoryUsd: 701 };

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

describe("accountAge", () => {
  it("says how old a Steam account is, in years or months", () => {
    expect(accountAge("2015-03-01T00:00:00+00:00", NOW)).toEqual({ text: "11 лет", fresh: false });
    expect(accountAge("2025-12-01T00:00:00+00:00", NOW)).toEqual({ text: "1 год", fresh: false });
    expect(accountAge("2026-09-01T00:00:00+00:00", NOW)).toEqual({ text: "3 мес.", fresh: true });
    expect(accountAge("2026-12-01T00:00:00+00:00", NOW)).toEqual({ text: "< 1 мес.", fresh: true });
    expect(accountAge(null, NOW)).toBeNull();
    expect(accountAge("garbage", NOW)).toBeNull();
  });
});

describe("csrepChips", () => {
  it("shows trust, hours, and nothing alarming for a clean account", () => {
    expect(csrepChips(CSREP)).toEqual([
      { text: "CSRep 92%", tone: "good", title: expect.any(String) },
      { text: "1 383 ч", tone: "neutral", title: expect.any(String) },
    ]);
  });

  it("puts bans and flags first, in red and orange", () => {
    const chips = csrepChips({ ...CSREP, trustScore: 30, bansCount: 2, flagsCount: 1, cs2Hours: 90 });
    expect(chips.map((c) => [c.text, c.tone])).toEqual([
      ["2 бана", "bad"],
      ["1 флаг", "warn"],
      ["CSRep 30%", "bad"],
      ["90 ч", "warn"],
    ]);
  });

  it("leaves out what CSRep didn't say", () => {
    expect(csrepChips({ trustScore: null, bansCount: 0, flagsCount: 0, cs2Hours: null, inventoryUsd: null })).toEqual([]);
  });
});

describe("csstChips", () => {
  it("shows the Steam account's age and XP level", () => {
    expect(csstChips(CSST, NOW).map((c) => [c.text, c.tone])).toEqual([
      ["Steam 11 лет", "neutral"],
      ["XP 40", "neutral"],
    ]);
  });

  it("warns about a fresh account", () => {
    const chips = csstChips({ ...CSST, steamCreatedAt: "2026-10-20T00:00:00+00:00", xpLevel: null }, NOW);
    expect(chips.map((c) => [c.text, c.tone])).toEqual([["Steam 1 мес.", "warn"]]);
  });
});
