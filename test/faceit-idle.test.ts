import { describe, expect, it } from "vitest";
import { faceitIdle, FACEIT_IDLE_DAYS } from "../src/shared/faceit-idle";

const NOW = Date.parse("2026-12-13T12:00:00Z");

describe("faceitIdle", () => {
  it("is null for a recent last match, or none at all", () => {
    expect(faceitIdle("2026-11-11T20:42:05+00:00", NOW)).toBeNull();
    expect(faceitIdle("2025-12-20T00:00:00Z", NOW)).toBeNull(); // under a year
    expect(faceitIdle(null, NOW)).toBeNull();
    expect(faceitIdle("garbage", NOW)).toBeNull();
  });

  it("says how long ago, in years and months, past a year", () => {
    expect(faceitIdle("2025-12-01T00:00:00Z", NOW)).toEqual({ days: 377, text: "1 год назад" });
    expect(faceitIdle("2024-06-01T00:00:00Z", NOW)).toEqual({ days: 925, text: "2 года назад" });
    expect(faceitIdle("2019-01-01T00:00:00Z", NOW)?.text).toBe("7 лет назад");
  });

  it("starts at a year", () => {
    expect(FACEIT_IDLE_DAYS).toBe(365);
  });
});
