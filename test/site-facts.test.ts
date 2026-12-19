import { describe, expect, it } from "vitest";
import { anomalyImpact, anomalyName, hoursText, notableAnomalies, plural } from "../src/renderer/site-facts";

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
  it("names CSRep's checks and impacts in Russian", () => {
    const read = (name: string, impact: string) => `${anomalyName({ name, impact })}: ${anomalyImpact({ name, impact })}`;
    expect(read("Match Manipulation", "High")).toBe("Манипуляция матчами: высокое");
    expect(read("Skill-group Expectations", "Low")).toBe("Не по рангу: низкое");
    expect(read("Something New", "Medium")).toBe("Something New: среднее");
  });

  it("keeps only the checks that found something", () => {
    expect(notableAnomalies([{ name: "Lobby Quality", impact: "No" }, { name: "Medal Boosting", impact: "Low" }])).toEqual([{ name: "Medal Boosting", impact: "Low" }]);
    expect(notableAnomalies(undefined)).toEqual([]);
  });
});
