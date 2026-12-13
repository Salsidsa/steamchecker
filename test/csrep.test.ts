import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import { CsrepError, CsrepScraper, normalizeFlaresolverrUrl, toCsrepSummary } from "../src/main/csrep";
import { parseCsrepHtml, type CsrepProfile } from "../src/main/csrep-parse";
import type { GameSource } from "../src/main/game/source";
import { mergeCsrepReputation } from "../src/main/reputation";
import { settingsFileStore, type KeyCrypto } from "../src/main/settings-file";
import type { MatchState } from "../src/shared/types";

const STEAM_A = "76561198149190660";
const STEAM_B = "76561198000000001";

const SAMPLE_CSREP_HTML = `
<html><body>
  <h1>[FR] enzomtp</h1>
  <button><span>1 Ban</span></button>
  <button><span>0 Flags</span></button>
  <button><span>0 Bans</span></button>
  <div>Trust Score <span>99%</span></div>
  <h2>Stats Overview</h2>
  <div>Time to Damage <span>543ms</span></div>
  <div>Preaim <span>10.9°</span></div>
  <div>Aim Accuracy <span>19.4%</span></div>
  <div>Head Accuracy <span>15.4%</span></div>
  <div><span class="section-label">Playtime</span><span class="font-display text-sm">1,383 h</span></div>
  <div><span class="section-label">Inventory</span><a href="/inventory">$701</a></div>
</body></html>
`;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("parseCsrepHtml", () => {
  it("parses Trust Score, Bans, Flags, Playtime, Inventory, and fallback metrics", () => {
    const parsed = parseCsrepHtml(SAMPLE_CSREP_HTML, STEAM_A);
    expect(parsed).toMatchObject({
      steamId: STEAM_A,
      trustScore: 99,
      bansCount: 1,
      flagsCount: 0,
      cs2Hours: 1383,
      inventoryUsd: 701,
      reactionMs: 543,
      preaim: 10.9,
      aimAccuracy: 19.4,
      headAccuracy: 15.4,
    });
  });

  it("parses CSRep Trust Score with tooltip, breakdown, and stats overview", () => {
    const html = `
      <html><body>
        <div>Trust Score ? 99 % EXCELLENT</div>
        <div>Breakdown Statistical Trust 99 Account Flags 92 Anomalies 100 + Account Bonus +7%</div>
        <div>Stats Overview Time to Damage 543 ms Reaction Time 372 ms Crosshair Placement 8.2° Preaim 10.9° K/D Ratio 0.97 ADR 78.5 Aim Accuracy 19.4 % Head Accuracy 15.4 % Wallbang Kill % 2.2 % Smoke Kill % 5.9 % HLTV Rating 2.0 1.05 KAST 66.8 %</div>
        <div>1 Ban 0 Flags 1,383 hrs $701</div>
      </body></html>
    `;
    expect(parseCsrepHtml(html, STEAM_A)).toMatchObject({
      steamId: STEAM_A,
      trustScore: 99,
      statisticalTrust: 99,
      accountFlagsScore: 92,
      anomaliesScore: 100,
      accountBonusPct: 7,
      reactionMs: 543,
      preaim: 10.9,
      aimAccuracy: 19.4,
      headAccuracy: 15.4,
      kdRatio: 0.97,
      adr: 78.5,
      hltvRating: 1.05,
      kastPct: 66.8,
      wallbangKillPct: 2.2,
      smokeKillPct: 5.9,
    });
  });

  it("returns null for Cloudflare challenge pages or missing player data", () => {
    expect(parseCsrepHtml("<html><script>window._cf_chl_opt={}</script></html>", STEAM_A)).toBeNull();
    expect(parseCsrepHtml("<html><body>Player not found</body></html>", STEAM_A)).toBeNull();
  });
});

describe("normalizeFlaresolverrUrl", () => {
  it("normalizes base URLs to /v1 and rejects non-http protocols", () => {
    expect(normalizeFlaresolverrUrl("http://localhost:8191")).toBe("http://localhost:8191/v1");
    expect(normalizeFlaresolverrUrl("http://localhost:8191/v1/")).toBe("http://localhost:8191/v1");
    expect(normalizeFlaresolverrUrl("ftp://localhost:8191")).toBeNull();
    expect(normalizeFlaresolverrUrl("not a url")).toBeNull();
  });
});

describe("CsrepScraper", () => {
  it("returns empty map when no FlareSolverr URL is configured", async () => {
    const fetchSpy = vi.fn();
    const scraper = new CsrepScraper(null, fetchSpy as unknown as typeof fetch);
    expect((await scraper.fetchPlayers([STEAM_A], 0)).size).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("in direct mode reads csrep.gg/player/<id> through the given fetch, without FlareSolverr", async () => {
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Accept")).toContain("text/html");
      const url = String(input);
      if (url === `https://csrep.gg/player/${STEAM_A}`) return new Response(SAMPLE_CSREP_HTML, { status: 200 });
      if (url === `https://csrep.gg/player/${STEAM_B}`) return new Response("Player not found", { status: 404 });
      throw new Error(`Unexpected URL: ${url}`);
    });
    const scraper = new CsrepScraper(null, fetchSpy as unknown as typeof fetch, undefined, { direct: true });
    const map = await scraper.fetchPlayers([STEAM_A, STEAM_B], 0);
    expect(map.get(STEAM_A)?.trustScore).toBe(99);
    expect(map.has(STEAM_B)).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("in direct mode stops the batch with cloudflare-blocked when csrep.gg still shows its challenge", async () => {
    const fetchSpy = vi.fn(async () => new Response("<html><title>Just a moment...</title><script>window._cf_chl_opt={}</script></html>", {
      status: 403,
      headers: { "cf-mitigated": "challenge" },
    }));
    const scraper = new CsrepScraper(null, fetchSpy as unknown as typeof fetch, undefined, { direct: true });
    await expect(scraper.fetchPlayers([STEAM_A, STEAM_B], 0)).rejects.toMatchObject({ kind: "cloudflare-blocked" });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("in direct mode prefers FlareSolverr when one is configured", async () => {
    const fetchSpy = vi.fn(async (input: string | URL | Request) => {
      if (String(input) === "http://localhost:8191/v1")
        return jsonResponse({ status: "ok", solution: { status: 200, response: SAMPLE_CSREP_HTML, cookies: [], userAgent: "UA" } });
      throw new Error(`Unexpected URL: ${String(input)}`);
    });
    const scraper = new CsrepScraper("http://localhost:8191", fetchSpy as unknown as typeof fetch, undefined, { direct: true });
    expect((await scraper.fetchPlayer(STEAM_A))?.trustScore).toBe(99);
  });

  it("uses FlareSolverr on first request, caches cf_clearance + UA, and reuses net.fetch for next player", async () => {
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === "http://localhost:8191/v1") {
        const body = JSON.parse(String(init?.body)) as { cmd: string; url: string };
        expect(body.cmd).toBe("request.get");
        expect(body.url).toBe(`https://csrep.gg/player/${STEAM_A}`);
        return jsonResponse({
          status: "ok",
          solution: {
            status: 200,
            response: SAMPLE_CSREP_HTML,
            cookies: [{ name: "cf_clearance", value: "abc123" }],
            userAgent: "MockUA/1.0",
          },
        });
      }
      if (url === `https://csrep.gg/player/${STEAM_B}`) {
        const headers = init?.headers as Record<string, string>;
        expect(headers.Cookie).toBe("cf_clearance=abc123");
        expect(headers["User-Agent"]).toBe("MockUA/1.0");
        return new Response(SAMPLE_CSREP_HTML.replace("1 Ban", "0 Bans").replace("99%", "85%"), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const scraper = new CsrepScraper("http://localhost:8191", fetchSpy as unknown as typeof fetch);
    const map = await scraper.fetchPlayers([STEAM_A, STEAM_B], 0);
    expect(map.get(STEAM_A)?.trustScore).toBe(99);
    expect(map.get(STEAM_B)?.trustScore).toBe(85);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("re-solves via FlareSolverr if cached cf_clearance receives a 403 challenge", async () => {
    let calls = 0;
    const fetchSpy = vi.fn(async (input: string | URL | Request) => {
      calls++;
      const url = String(input);
      if (url === "http://localhost:8191/v1") {
        return jsonResponse({
          status: "ok",
          solution: {
            status: 200,
            response: SAMPLE_CSREP_HTML,
            cookies: [{ name: "cf_clearance", value: `token-${calls}` }],
            userAgent: "MockUA/1.0",
          },
        });
      }
      // Cached clearance gets 403 once
      return new Response("<html>Just a moment</html>", {
        status: 403,
        headers: { "cf-mitigated": "challenge" },
      });
    });

    const scraper = new CsrepScraper("http://localhost:8191", fetchSpy as unknown as typeof fetch);
    await scraper.fetchPlayer(STEAM_A);
    const second = await scraper.fetchPlayer(STEAM_B);
    expect(second?.trustScore).toBe(99);
    expect(calls).toBe(3); // FlareSolverr(A) -> direct 403(B) -> FlareSolverr(B)
  });

  it("throws proxy-unreachable when FlareSolverr cannot be reached", async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const scraper = new CsrepScraper("http://localhost:8191", fetchSpy as unknown as typeof fetch);
    await expect(scraper.fetchPlayers([STEAM_A], 0)).rejects.toBeInstanceOf(CsrepError);
    await expect(scraper.fetchPlayers([STEAM_A], 0)).rejects.toMatchObject({ kind: "proxy-unreachable" });
  });
});

describe("mergeCsrepReputation & toCsrepSummary", () => {
  it("overrides non-banned reputation to BANNED when bansCount > 0", () => {
    const p: CsrepProfile = {
      steamId: STEAM_A,
      trustScore: 99,
      bansCount: 1,
      flagsCount: 0,
      cs2Hours: 1383,
      inventoryUsd: 701,
      reactionMs: 543,
      preaim: 10.9,
      aimAccuracy: 19.4,
      headAccuracy: 15.4,
      statisticalTrust: 99,
      accountFlagsScore: 92,
      anomaliesScore: 100,
      accountBonusPct: 7,
      kdRatio: 0.97,
      adr: 78.5,
      hltvRating: 1.05,
      kastPct: 66.8,
      wallbangKillPct: 2.2,
      smokeKillPct: 5.9,
    };
    expect(mergeCsrepReputation({ score: 88, tier: "TRUSTED", confidence: 0.9, reasons: [] }, p)).toEqual({
      score: 73,
      tier: "NORMAL",
      confidence: 0.9,
      reasons: ["Бан на аккаунте (CSRep: 1, -15)"],
    });
    expect(toCsrepSummary(p)).toMatchObject({
      trustScore: 99,
      bansCount: 1,
      flagsCount: 0,
      cs2Hours: 1383,
      inventoryUsd: 701,
      statisticalTrust: 99,
      accountFlagsScore: 92,
      anomaliesScore: 100,
      accountBonusPct: 7,
      kdRatio: 0.97,
      adr: 78.5,
      hltvRating: 1.05,
      kastPct: 66.8,
      wallbangKillPct: 2.2,
      smokeKillPct: 5.9,
    });
  });

  it("preserves Leetify score/tier while appending flags, low hours, and low trust", () => {
    const p: CsrepProfile = {
      steamId: STEAM_A,
      trustScore: 35,
      bansCount: 0,
      flagsCount: 2,
      cs2Hours: 95,
      inventoryUsd: null,
      reactionMs: null,
      preaim: null,
      aimAccuracy: null,
      headAccuracy: null,
      statisticalTrust: null,
      accountFlagsScore: null,
      anomaliesScore: null,
      accountBonusPct: null,
      kdRatio: null,
      adr: null,
      hltvRating: null,
      kastPct: null,
      wallbangKillPct: null,
      smokeKillPct: null,
    };
    expect(mergeCsrepReputation({ score: 72, tier: "NORMAL", confidence: 0.8, reasons: [] }, p)).toEqual({
      score: 72,
      tier: "NORMAL",
      confidence: 0.8,
      reasons: ["Флаги CSRep (2)", "Мало часов в CS2 (95 ч по CSRep)", "Низкий trust на CSRep (35%)"],
    });

    // When Leetify has no profile (null), a rated CSRep trustScore (>= 50) maps to TRUSTED/NORMAL instead of UNKNOWN
    expect(mergeCsrepReputation(null, { ...p, trustScore: 99, flagsCount: 0, cs2Hours: 1383 })).toEqual({
      score: 99,
      tier: "TRUSTED",
      confidence: 0.7,
      reasons: [],
    });
  });
});

describe("settingsFileStore flaresolverrUrl", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("persists and loads flaresolverrUrl", () => {
    const dir = mkdtempSync(join(tmpdir(), "cs2clean-csrep-"));
    dirs.push(dir);
    const keychain: KeyCrypto = {
      isAvailable: () => false,
      encrypt: (s) => s,
      decrypt: (s) => s,
    };
    const store = settingsFileStore(join(dir, "settings.json"), keychain);
    store.save({ flaresolverrUrl: "http://localhost:8191/v1" });
    expect(store.load().flaresolverrUrl).toBe("http://localhost:8191/v1");
  });
});

describe("Controller CSRep FlareSolverr integration", () => {
  function fakeSource(): { source: GameSource; emitMatch: (m: MatchState | null) => void } {
    const emitter = new EventEmitter() as GameSource;
    emitter.kind = "steam";
    emitter.start = () => {};
    emitter.stop = () => {};
    return {
      source: emitter,
      emitMatch: (m) => emitter.emit("match", m),
    };
  }

  it("enriches lobby rows via FlareSolverr and stays non-blocking when FlareSolverr is down", async () => {
    let proxyDown = false;
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "http://localhost:8191/v1") {
        if (proxyDown) throw new Error("ECONNREFUSED");
        return jsonResponse({
          status: "ok",
          solution: {
            status: 200,
            response: SAMPLE_CSREP_HTML,
            cookies: [{ name: "cf_clearance", value: "tok" }],
            userAgent: "UA",
          },
        });
      }
      return jsonResponse({
        name: "PlayerA",
        steam64_id: STEAM_A,
        total_matches: 40,
        winrate: 0.5,
        ranks: { leetify: 1.0, premier: 15000, faceit: 6 },
        rating: { aim: 50, positioning: 50, utility: 50, clutch: 0.1, opening: 0.05 },
        stats: {
          preaim: 12,
          reaction_time_ms: 550,
          accuracy_head: 20,
          spray_accuracy: 35,
          accuracy_enemy_spotted: 34,
          counter_strafing_good_shots_ratio: 80,
          ct_opening_duel_success_percentage: 50,
          t_opening_duel_success_percentage: 50,
        },
        bans: [],
        recent_matches: [],
      });
    });

    const { source, emitMatch } = fakeSource();
    let saved: Record<string, unknown> = { flaresolverrUrl: "http://localhost:8191/v1" };
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => saved, save: (s) => { saved = s as Record<string, unknown>; } },
      overlay: { hotkey: "Shift+F2", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      scrape: async () => ({ ok: false, reason: "disabled in test" }),
    });

    controller.start();
    emitMatch({
      map: "de_mirage",
      mode: "premier",
      phase: "live",
      players: [{ slot: 1, name: "PlayerA", steamId: STEAM_A, isLocal: false, side: "CT" }],
    });

    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.status).toBe("ok"));
    const row = controller.state.lobby.rows[0];
    expect(controller.state.csrep.reachable).toBe(true);
    expect(row.reputation?.tier).toBe("NORMAL");
    expect(row.reputation?.score).toBe(69);
    expect(row.classification).toBe("NORMAL");
    expect(row.csrep?.trustScore).toBe(99);
    expect(row.csrep?.cs2Hours).toBe(1383);

    proxyDown = true;
    expect(controller.setFlaresolverrUrl("http://localhost:8191")).toBe(true);
    await vi.waitFor(() => expect(controller.state.csrep.reachable).toBe(false));
    expect(controller.state.notice).toContain("FlareSolverr");
    expect(controller.state.lobby.rows[0]?.status).toBe("ok");

    controller.clearFlaresolverrUrl();
    expect(controller.state.csrep.hasProxy).toBe(false);
    controller.stop();
  });

  it("reads csrep.gg directly, asks for verification when Cloudflare blocks it, and fills the rows after it", async () => {
    let blocked = true;
    const csrepFetch = vi.fn(async () => blocked
      ? new Response("<html><title>Just a moment...</title><script>window._cf_chl_opt={}</script></html>", { status: 403, headers: { "cf-mitigated": "challenge" } })
      : new Response(SAMPLE_CSREP_HTML, { status: 200 }));
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "not found" }, 404));
    const { source, emitMatch } = fakeSource();
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => ({}), save: () => {} },
      overlay: { hotkey: "F8", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csrepFetchImpl: csrepFetch as unknown as typeof fetch,
      scrape: async () => ({ profiles: new Map(), status: { state: "ready", problem: null, reason: null, detail: null } }),
    });

    controller.start();
    emitMatch({ map: "de_mirage", mode: "premier", phase: "warmup", players: [{ slot: 1, name: "PlayerA", steamId: STEAM_A, isLocal: false, side: "CT" }] });

    await vi.waitFor(() => expect(controller.state.sitesNeedingCheck).toContain("csrep.gg"));
    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.status).toBe("ok"));
    expect(controller.state.lobby.rows[0]?.csrep ?? null).toBeNull();

    blocked = false;
    controller.siteVerified("csrep.gg");
    expect(controller.state.sitesNeedingCheck).not.toContain("csrep.gg");
    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.csrep?.trustScore).toBe(99));
    controller.stop();
  });

  it("keeps INSUFFICIENT_DATA when neither Leetify nor CSRep has data (unrated CSRep profile)", async () => {
    const unratedHtml = `
      <html><body>
        <h1>Sorry for what?</h1>
        <button><span>0 Bans</span></button>
        <button><span>0 Flags</span></button>
        <div>Trust Score <span>—</span></div>
        <div>Account Flags <span>100</span></div>
        <div>Anomalies <span>100</span></div>
      </body></html>
    `;
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "http://localhost:8191/v1") {
        return jsonResponse({
          status: "ok",
          solution: {
            status: 200,
            response: unratedHtml,
            cookies: [{ name: "cf_clearance", value: "tok" }],
            userAgent: "UA",
          },
        });
      }
      return jsonResponse({ error: "not found" }, 404);
    });

    const { source, emitMatch } = fakeSource();
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => ({ flaresolverrUrl: "http://localhost:8191/v1" }), save: () => {} },
      overlay: { hotkey: "Shift+F2", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      scrape: async () => ({ profiles: new Map(), status: { state: "ready", problem: null, reason: null, detail: null } }),
    });

    controller.start();
    emitMatch({
      map: "de_dust2",
      mode: "retakes",
      phase: "warmup",
      players: [{ slot: 1, name: "Sorry for what?", steamId: STEAM_A, isLocal: false, side: "CT" }],
    });

    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.status).toBe("ok"));
    const row = controller.state.lobby.rows[0];
    expect(row.classification).toBe("INSUFFICIENT_DATA");
    expect(row.reputation).toBeNull();
    controller.stop();
  });

  it("emits Leetify + CSRep results before a slow csst.at scrape finishes", async () => {
    const csrepHtml = `
      <html><body>
        <h1>PlayerA</h1>
        <button><span>0 Bans</span></button>
        <button><span>0 Flags</span></button>
        <div>Trust Score <span>99%</span></div>
        <div>Account Flags <span>100</span></div>
        <div>Anomalies <span>100</span></div>
        <div>CS2 Hours <span>1383h</span></div>
      </body></html>
    `;
    let resolveScrape!: (value: { profiles: Map<string, never>; status: { state: "ready"; problem: null; reason: null; detail: null } }) => void;
    const scrapePromise = new Promise<{ profiles: Map<string, never>; status: { state: "ready"; problem: null; reason: null; detail: null } }>((resolve) => {
      resolveScrape = resolve;
    });

    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "http://localhost:8191/v1") {
        return jsonResponse({
          status: "ok",
          solution: {
            status: 200,
            response: csrepHtml,
            cookies: [{ name: "cf_clearance", value: "tok" }],
            userAgent: "UA",
          },
        });
      }
      if (url.includes("leetify.com") && url.includes(STEAM_A)) {
        return jsonResponse({
          name: "PlayerA",
          steam64_id: STEAM_A,
          total_matches: 40,
          winrate: 0.5,
          ranks: { leetify: 1.0, premier: 15000, faceit: 6 },
          rating: { aim: 50, positioning: 50, utility: 50, clutch: 0.1, opening: 0.05 },
          stats: {
            preaim: 12,
            reaction_time_ms: 550,
            accuracy_head: 20,
            spray_accuracy: 35,
            accuracy_enemy_spotted: 34,
            counter_strafing_good_shots_ratio: 80,
            ct_opening_duel_success_percentage: 50,
            t_opening_duel_success_percentage: 50,
          },
          bans: [],
          recent_matches: [],
        });
      }
      return jsonResponse({ error: "not found" }, 404);
    });

    const { source, emitMatch } = fakeSource();
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => ({ flaresolverrUrl: "http://localhost:8191/v1" }), save: () => {} },
      overlay: { hotkey: "Shift+F2", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
      lobby: { debounceMs: 0 },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      scrape: () => scrapePromise,
    });

    controller.start();
    emitMatch({
      map: "de_mirage",
      mode: "premier",
      phase: "live",
      players: [
        { slot: 1, name: "PlayerA", steamId: STEAM_A, isLocal: false, side: "CT" },
        { slot: 2, name: "PlayerB", steamId: "76561198000000002", isLocal: false, side: "T" },
      ],
    });

    // While csst.at scrape is still pending for PlayerB, early Leetify + CSRep enrichment for PlayerA should already be visible.
    await vi.waitFor(() => {
      const row = controller.state.lobby.rows[0];
      expect(row?.status).toBe("ok");
      expect(row?.csrep?.trustScore).toBe(99);
    }, { timeout: 3000 });

    resolveScrape({ profiles: new Map(), status: { state: "ready", problem: null, reason: null, detail: null } });
    await vi.waitFor(() => expect(controller.state.lobby.rows[1]?.status).toBe("ok"));
    expect(controller.state.lobby.rows[0]?.csrep?.trustScore).toBe(99);
    controller.stop();
  });
});

describe("parseCsrepHtml on a real csrep.gg page", () => {
  const REAL = readFileSync(join(process.cwd(), "fixtures/csrep-player.html"), "utf8");

  it("reads a page shown with decimal commas (a Russian-locale browser)", () => {
    expect(parseCsrepHtml(REAL, STEAM_A)).toMatchObject({
      trustScore: 100,
      statisticalTrust: 99,
      accountFlagsScore: 100,
      anomaliesScore: 99,
      accountBonusPct: 10,
      bansCount: 0,
      flagsCount: 0,
      reactionMs: 431,
      preaim: 10.6,
      aimAccuracy: 16.9,
      headAccuracy: 27.4,
      kdRatio: 1.54,
      adr: 99.2,
      hltvRating: 1.47,
      kastPct: 76.8,
      wallbangKillPct: 4.9,
      smokeKillPct: 9,
      cs2Hours: null, // "Playtime Private"
      inventoryUsd: null,
    });
  });

  it("reads the same page shown with decimal points (an English-locale browser)", () => {
    const en = REAL.replace(/(\d),(\d{1,2})(?!\d)/g, "$1.$2");
    expect(parseCsrepHtml(en, STEAM_A)).toMatchObject({ preaim: 10.6, kdRatio: 1.54, adr: 99.2, hltvRating: 1.47 });
  });

  it("still reads thousands with a comma or a space", () => {
    const html = `<div>Trust Score <span>90%</span></div><div><span>Playtime</span><span>1,383 h</span></div><div><span>Inventory</span><span>$1 234</span></div>`;
    expect(parseCsrepHtml(html, STEAM_A)).toMatchObject({ cs2Hours: 1383, inventoryUsd: 1234 });
  });
});

describe("csrep anomalies", () => {
  const REAL = readFileSync(join(process.cwd(), "fixtures/csrep-player.html"), "utf8");

  it("lists every anomaly check with its impact", () => {
    expect(parseCsrepHtml(REAL, STEAM_A)?.anomalies).toEqual([
      { name: "Skill-group Expectations", impact: "No" },
      { name: "Match Manipulation", impact: "No" },
      { name: "Lobby Quality", impact: "No" },
      { name: "Medal Boosting", impact: "No" },
    ]);
  });

  it("reads an anomaly that has an impact", () => {
    const html = REAL.replace("<span>Match Manipulation</span></div>\n<div><span>No Impact", "<span>Match Manipulation</span></div>\n<div><span>High Impact");
    expect(parseCsrepHtml(html, STEAM_A)?.anomalies).toContainEqual({ name: "Match Manipulation", impact: "High" });
  });

  it("is an empty list when the page has no anomaly section", () => {
    expect(parseCsrepHtml(SAMPLE_CSREP_HTML, STEAM_A)?.anomalies).toEqual([]);
  });
});

describe("csrep in direct mode when Cloudflare steps in mid-batch", () => {
  it("keeps the players already read, and still says the site wants its check", async () => {
    let n = 0;
    const fetchSpy = vi.fn(async () => (++n <= 2
      ? new Response(SAMPLE_CSREP_HTML, { status: 200 })
      : new Response("<html><title>Just a moment...</title><script>window._cf_chl_opt={}</script></html>", { status: 403, headers: { "cf-mitigated": "challenge" } })));
    const scraper = new CsrepScraper(null, fetchSpy as unknown as typeof fetch, undefined, { direct: true });
    const ids = ["76561198000000401", "76561198000000402", "76561198000000403", "76561198000000404"];
    const err = await scraper.fetchPlayers(ids, 0).then(() => null, (e: unknown) => e as CsrepError);
    expect(err?.kind).toBe("cloudflare-blocked");
    expect(err?.partial?.size).toBe(2);
  });
});

describe("parseNum", () => {
  it("reads thousands with a dot (a German-locale page) and ignores a trailing separator", async () => {
    const { parseNum } = await import("../src/main/csrep-parse");
    expect(parseNum("1.383")).toBe(1383);
    expect(parseNum("12.345.678")).toBe(12345678);
    expect(parseNum("1.54")).toBe(1.54);
    expect(parseNum("85,")).toBe(85);
    expect(parseNum("99,2")).toBe(99.2);
  });

  it("doesn't let a number in the page end on a separator", () => {
    const html = `<div>Trust Score <span>90%</span></div><div><span>ADR</span><span>85,</span></div>`;
    expect(parseCsrepHtml(html, STEAM_A)?.adr).toBe(85);
  });
});
