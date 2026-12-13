import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import { enrichAnswerWithCsst } from "../src/main/enrich";
import type { GameSource } from "../src/main/game/source";
import type { HeroScrape } from "../src/main/leetify-hero";
import type { LobbyAnswer } from "../src/main/lobby";
import type { CsstSummary, MatchState, PlayerDetail } from "../src/shared/types";

const KNOWN = "76561198000000011"; // on Leetify
const UNKNOWN = "76561198000000012"; // not on Leetify: csst.at's Leetify numbers stand in

const SUMMARY: CsstSummary = {
  name: "x", premier: 18500, premierPeak: 19000, faceitElo: 2100, faceitLevel: 8, faceitMatches: 900, faceitWinrate: 52,
  faceitKd: 1.1, faceitHsPct: 45, faceitAdr: 80, faceitLastMatch: null, steamCreatedAt: "2015-01-01T00:00:00+00:00",
  xpLevel: 40, commendations: 120, country: "DE", aim: 70, preaim: 9, reactionMs: 520, leetifyRating: 1.2, hsKills: 40,
};

function metrics(over: Partial<PlayerDetail["metrics"]> = {}): PlayerDetail["metrics"] {
  return {
    leetify: null, aim: null, positioning: null, utility: null, clutch: null, opening: null, preaim: null, reactionMs: null,
    headAccuracy: null, headshotKills: null, sprayAccuracy: null, spottedAccuracy: null, counterStrafing: null,
    ctOpeningDuel: null, tOpeningDuel: null, premier: null, faceit: null, faceitElo: null, totalMatches: null, winrate: null,
    ...over,
  };
}

describe("enrichAnswerWithCsst", () => {
  const base: LobbyAnswer = { steamId: KNOWN, classification: "NORMAL", totalMatches: 10 };

  it("puts csst.at's summary on the answer", () => {
    expect(enrichAnswerWithCsst(base, SUMMARY).csst).toEqual(SUMMARY);
  });

  it("leaves the answer as it is without a summary", () => {
    expect(enrichAnswerWithCsst(base, undefined)).toBe(base);
  });

  it("fills Premier and FACEIT on the card only where Leetify had none", () => {
    const detail = { score: 50, outlier: 0, levels: { rating: "LOW", aim: "LOW", clutch: "LOW" }, source: "leetify", matches: null,
      metrics: metrics({ premier: 20000 }) } as PlayerDetail;
    const out = enrichAnswerWithCsst({ ...base, detail }, SUMMARY);
    expect(out.detail?.metrics.premier).toBe(20000);
    expect(out.detail?.metrics.faceit).toBe(8);
    expect(out.detail?.metrics.faceitElo).toBe(2100);
  });
});

describe("Controller with csst.at for every player", () => {
  function fakeSource(): { source: GameSource; emitMatch: (m: MatchState | null) => void } {
    const emitter = new EventEmitter() as GameSource;
    emitter.kind = "steam";
    emitter.start = () => {};
    emitter.stop = () => {};
    return { source: emitter, emitMatch: (m) => emitter.emit("match", m) };
  }

  it("asks csst.at once for everybody, shows its summaries, and uses it as Leetify's fallback", async () => {
    const leetifyProfile = (id: string) => ({
      steam64_id: id, name: "P", total_matches: 40, winrate: 0.5,
      ranks: { leetify: 1.0, premier: 15000, faceit: 6 },
      rating: { aim: 50, positioning: 50, utility: 50, clutch: 0.1, opening: 0.05 },
      stats: { preaim: 12, reaction_time_ms: 550, accuracy_head: 20, spray_accuracy: 35, accuracy_enemy_spotted: 34,
        counter_strafing_good_shots_ratio: 80, ct_opening_duel_success_percentage: 50, t_opening_duel_success_percentage: 50 },
      bans: [], recent_matches: [],
    });
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes(KNOWN)) return new Response(JSON.stringify(leetifyProfile(KNOWN)), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
    });
    const csst = vi.fn(async (ids: string[]): Promise<HeroScrape> => ({
      profiles: new Map([[UNKNOWN, { steam64_id: UNKNOWN, name: null, source: "csst.at" as const, total_matches: 30, winrate: 0.5,
        ranks: { leetify: 1.1 }, rating: { aim: 60, utility: 50 }, stats: { preaim: 10, reaction_time_ms: 540 } }]]),
      summaries: new Map(ids.map((id) => [id, { ...SUMMARY, name: id }])),
      status: { state: "ready", problem: null, reason: null, detail: null },
    }));

    const { source, emitMatch } = fakeSource();
    const controller = new Controller({
      version: "test", source,
      store: { load: () => ({}), save: () => {} },
      overlay: { hotkey: "F8", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csst,
    });
    controller.start();
    emitMatch({ map: "de_nuke", mode: "premier", phase: "warmup", localSteamId: null, players: [
      { slot: 0, name: "Known", steamId: KNOWN, isLocal: false, side: "CT" },
      { slot: 1, name: "Unknown", steamId: UNKNOWN, isLocal: false, side: "T" },
    ] });

    await vi.waitFor(() => expect(controller.state.lobby.rows.every((r) => r.status === "ok")).toBe(true));
    const rows = controller.state.lobby.rows;
    expect(csst).toHaveBeenCalledTimes(1);
    expect(csst.mock.calls[0][0].sort()).toEqual([KNOWN, UNKNOWN].sort());
    expect(rows.find((r) => r.steamId === KNOWN)?.csst?.premier).toBe(18500);
    expect(rows.find((r) => r.steamId === UNKNOWN)?.csst?.faceitElo).toBe(2100);
    expect(rows.find((r) => r.steamId === UNKNOWN)?.detail?.source).toBe("csst.at");
    controller.stop();
  });
});

describe("Controller when Leetify wants a key and there is none", () => {
  it("doesn't block the lobby: csst.at answers, Leetify is skipped afterwards, and the window says why", async () => {
    const leetifyCalls: string[] = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      leetifyCalls.push(String(input));
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
    });
    const csst = vi.fn(async (ids: string[]): Promise<HeroScrape> => ({
      profiles: new Map(),
      summaries: new Map(ids.map((id) => [id, { ...SUMMARY, name: id }])),
      status: { state: "ready", problem: null, reason: null, detail: null },
    }));
    const source = new EventEmitter() as GameSource;
    source.kind = "steam";
    source.start = () => {};
    source.stop = () => {};
    const controller = new Controller({
      version: "test", source,
      store: { load: () => ({}), save: () => {} },
      overlay: { hotkey: "F8", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csst,
      lobby: { debounceMs: 0 },
    });
    controller.start();
    source.emit("match", { map: "de_nuke", mode: "premier", phase: "warmup", localSteamId: null, players: [
      { slot: 0, name: "A", steamId: KNOWN, isLocal: false, side: "CT" },
    ] });
    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.status).toBe("ok"));
    expect(controller.state.lobby.error).toBeNull();
    expect(controller.state.lobby.rows[0]?.csst?.premier).toBe(18500);
    expect(controller.state.leetify.needsKey).toBe(true);

    const before = leetifyCalls.length;
    source.emit("match", { map: "de_nuke", mode: "premier", phase: "warmup", localSteamId: null, players: [
      { slot: 0, name: "A", steamId: KNOWN, isLocal: false, side: "CT" },
      { slot: 1, name: "B", steamId: UNKNOWN, isLocal: false, side: "T" },
    ] });
    await vi.waitFor(() => expect(controller.state.lobby.rows[1]?.status).toBe("ok"));
    expect(leetifyCalls.length).toBe(before); // Leetify isn't asked again without a key
    controller.stop();
  });
});

describe("enrichAnswerWithCsst and a long-idle FACEIT account", () => {
  const idle = { ...SUMMARY, faceitLastMatch: "2023-01-01T00:00:00Z" };
  const rep = { score: 90, tier: "NORMAL", confidence: 0.9, reasons: ["something"] } as LobbyAnswer["reputation"];

  it("raises the class to at least ELEVATED and says why", () => {
    const out = enrichAnswerWithCsst({ steamId: KNOWN, classification: "NORMAL", totalMatches: 10, reputation: rep }, idle);
    expect(out.classification).toBe("ELEVATED");
    expect(out.reputation?.reasons.at(-1)).toMatch(/^Последний матч на FACEIT \d+ (год|года|лет) назад$/);
    expect(rep?.reasons).toEqual(["something"]); // the original answer is left as it was
  });

  it("raises a player without a class too, and never lowers a higher one", () => {
    expect(enrichAnswerWithCsst({ steamId: KNOWN, classification: null, totalMatches: 0 }, idle).classification).toBe("ELEVATED");
    expect(enrichAnswerWithCsst({ steamId: KNOWN, classification: "INSUFFICIENT_DATA", totalMatches: 0 }, idle).classification).toBe("ELEVATED");
    expect(enrichAnswerWithCsst({ steamId: KNOWN, classification: "HIGH", totalMatches: 10 }, idle).classification).toBe("HIGH");
  });

  it("leaves a recently active player alone", () => {
    const fresh = { ...SUMMARY, faceitLastMatch: new Date().toISOString() };
    expect(enrichAnswerWithCsst({ steamId: KNOWN, classification: "NORMAL", totalMatches: 10, reputation: rep }, fresh).classification).toBe("NORMAL");
  });
});

describe("enrichAnswerWithCsst keeps the summary whole", () => {
  it("keeps csst.at's last FACEIT match date on the answer, for the card", () => {
    const idle = { ...SUMMARY, faceitLastMatch: "2023-01-01T00:00:00Z" };
    expect(enrichAnswerWithCsst({ steamId: KNOWN, classification: "NORMAL", totalMatches: 1 }, idle).csst?.faceitLastMatch).toBe("2023-01-01T00:00:00Z");
  });
});
