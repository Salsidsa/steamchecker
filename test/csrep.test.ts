import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import { CSREP_READY, CsrepSite, toCsrepSummary } from "../src/main/csrep";
import { parseCsrepHtml, parseMore, type CsrepProfile } from "../src/main/csrep-parse";
import type { CsstPage } from "../src/main/csst";
import type { GameSource } from "../src/main/game/source";
import { missed } from "../src/main/player-source";
import { mergeCsrepReputation } from "../src/main/reputation";
import type { MatchState } from "../src/shared/types";
import { csstWith, fakeSource as fakeSite } from "./sources";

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

const CHALLENGE = () => new Response("<html><title>Just a moment...</title><script>window._cf_chl_opt={}</script></html>", {
  status: 403,
  headers: { "cf-mitigated": "challenge" },
});
/** A clock three minutes on at every look, so each try counts (they count at most once in two minutes). */
const stepping = () => { let t = 0; return () => (t += 3 * 60_000); };
const site = (fetchImpl: unknown) => new CsrepSite(fetchImpl as typeof fetch, { delayMs: 0, now: stepping() });

describe("CsrepSite", () => {
  it("is off without the Cloudflare-aware fetch, or when switched off in Settings", () => {
    expect(new CsrepSite(null).enabled).toBe(false);
    const csrep = site(vi.fn());
    expect(csrep.enabled).toBe(true);
    csrep.off = true;
    expect(csrep.enabled).toBe(false);
  });

  it("reads csrep.gg/player/<id> through the given fetch", async () => {
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Accept")).toContain("text/html");
      const url = String(input);
      if (url === `https://csrep.gg/player/${STEAM_A}`) return new Response(SAMPLE_CSREP_HTML, { status: 200 });
      if (url === `https://csrep.gg/player/${STEAM_B}`) return new Response("Player not found", { status: 404 });
      throw new Error(`Unexpected URL: ${url}`);
    });
    const out = await site(fetchSpy).lookup([STEAM_A, STEAM_B]);
    expect(out.get(STEAM_A)).toMatchObject({ kind: "data", data: { trustScore: 99 } });
    expect(out.get(STEAM_B)).toEqual({ kind: "nothing" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("asks again for a player csrep.gg hasn't scored yet, five pages at most, and is done once there is a score", async () => {
    const unrated = "<p>Trust Score — Unrated Breakdown Statistical Trust — Account Flags 92 Anomalies 100 Stats Overview K/D Ratio 2.94 ADR 150.3</p>";
    const asked = async (csrep: CsrepSite) => (await csrep.lookup([STEAM_A])).get(STEAM_A);
    const never = site(async () => new Response(unrated));
    const seen = [];
    for (let i = 0; i < 5; i++) seen.push(await asked(never));
    expect(seen.map((a) => a?.kind === "data" && a.data.trustScore === null && !!a.unfinished)).toEqual([true, true, true, true, false]);

    let pages = 0;
    const later = site(async () => new Response(++pages === 1 ? unrated : SAMPLE_CSREP_HTML));
    expect(await asked(later)).toMatchObject({ unfinished: true, data: { trustScore: null, accountFlagsScore: 92 } });
    const scored = await asked(later);
    expect(scored).toMatchObject({ kind: "data", data: { trustScore: 99 } });
    expect(scored).not.toHaveProperty("unfinished");
  });

  it("asks a player whose page failed last after that, so one player's error doesn't cost everybody their data", async () => {
    const ids = ["76561198000000101", "76561198000000102", "76561198000000103"];
    const csrep = site(async (url: string) => (url.endsWith(ids[0]) ? new Response("oops", { status: 500 }) : new Response(SAMPLE_CSREP_HTML)));
    const kinds = async () => { const a = await csrep.lookup(ids); return ids.map((id) => a.get(id)?.kind); };
    expect(await kinds()).toEqual(["missed", "missed", "missed"]); // the first stands for the site
    expect(await kinds()).toEqual(["missed", "data", "data"]);
    expect(await kinds()).toEqual(["missed", "data", "data"]);
  });

  it("takes a page it can't read for a hiccup, not for csrep.gg knowing nothing about the player", async () => {
    const answer = async (html: string) => (await site(async () => new Response(html)).lookup([STEAM_A])).get(STEAM_A);
    expect(await answer("<html><head><title>CSRep.gg</title></head><body>Loading</body></html>")).toMatchObject({ kind: "missed", reason: "broken" });
    expect(await answer("<html><body>Player not found</body></html>")).toEqual({ kind: "nothing" });
  });

  describe("CSREP_READY, run in the page", () => {
    const ready = (text: string, ms = 1000) =>
      new Function("document", "performance", "window", `return ${CSREP_READY}`)(
        { body: { innerText: text }, head: { appendChild: (e: unknown) => e }, querySelector: () => null, createElement: () => ({}), querySelectorAll: () => ["0 Bans", "0 Flags", "0 Bans"].map((textContent) => ({ textContent })) }, { now: () => ms }, {});
    const scores = "TRUST SCORE\n100%\nStatistical Trust 99\n", anomalies = "Anomalies\nMatch Manipulation\nNo Impact\n";

    it("waits for the anomaly checks, which come after the scores", () => {
      expect(ready("")).toBe(false);
      expect(ready(scores)).toBe(false);
      expect(ready(scores + anomalies)).toBe(true);
    });

    it("does with the scores after a while, and with whatever there is after a longer one", () => {
      expect(ready(scores, 6000)).toBe(true);
      expect(ready("Loading", 6000)).toBe(false);
      expect(ready("Loading", 13_000)).toBe(true);
    });

    it("doesn't wait for a player csrep.gg says it doesn't know", () => {
      expect(ready("Player not found")).toBe(true);
    });
  });

  it("stops asking when csrep.gg says it is too much, and leaves the rest for later", async () => {
    const fetchSpy = vi.fn(async () => (fetchSpy.mock.calls.length > 1 ? new Response("slow down", { status: 429 }) : new Response(SAMPLE_CSREP_HTML)));
    const ids = [STEAM_A, STEAM_B, "76561198000000003", "76561198000000004"];
    const out = await site(fetchSpy).lookup(ids);
    expect(ids.map((id) => { const a = out.get(id)!; return a.kind === "missed" ? a.reason : a.kind; })).toEqual(["data", "busy", "busy", "busy"]);
    expect(fetchSpy.mock.calls.length).toBeLessThanOrEqual(3); // both workers were on their way
  });

  it("asks about one player only while csrep.gg still shows its challenge", async () => {
    const fetchSpy = vi.fn(async () => CHALLENGE());
    const out = await site(fetchSpy).lookup([STEAM_A, STEAM_B]);
    expect([...out.values()].map((a) => a.kind === "missed" && a.reason)).toEqual(["check", "check"]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("says why a page couldn't be fetched", async () => {
    const out = await site(async () => { throw new Error("ECONNRESET"); }).lookup([STEAM_A]);
    expect(out.get(STEAM_A)).toEqual({ kind: "missed", reason: "unavailable", detail: "ошибка сети (ECONNRESET)" });
  });

  it("doesn't take being switched off halfway through a lobby for csrep.gg knowing nobody", async () => {
    const csrep = site(async () => { csrep.off = true; return new Response(SAMPLE_CSREP_HTML); });
    const out = await csrep.lookup([STEAM_A, STEAM_B]);
    expect(out.get(STEAM_A)?.kind).toBe("data");
    expect(out.get(STEAM_B)?.kind).toBe("missed");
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

describe("Controller and CSRep", () => {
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

  const LEETIFY_A = {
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
  };

  it("enriches lobby rows with csrep.gg's pages", async () => {
    const csrepFetch = vi.fn(async () => new Response(SAMPLE_CSREP_HTML, { status: 200 }));
    const fetchImpl = vi.fn(async () => jsonResponse(LEETIFY_A));
    const { source, emitMatch } = fakeSource();
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => ({}), save: () => {} },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csrepFetchImpl: csrepFetch as unknown as typeof fetch,
      csrepDelayMs: 0,
    });

    controller.start();
    emitMatch({ map: "de_mirage", mode: "premier", phase: "live", players: [{ slot: 1, name: "PlayerA", steamId: STEAM_A, isLocal: false, side: "CT" }] });

    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.csrep?.trustScore).toBe(99));
    const row = controller.state.lobby.rows[0];
    expect(controller.state.csrep).toMatchObject({ reachable: true, enabled: true });
    expect(row.reputation?.tier).toBe("NORMAL");
    expect(row.reputation?.score).toBe(69);
    expect(row.classification).toBe("NORMAL");
    expect(row.csrep?.cs2Hours).toBe(1383);
    controller.stop();
  });

  it("stays non-blocking when csrep.gg can't be reached: the rows come from the other sites, without a notice", async () => {
    const csrepFetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const fetchImpl = vi.fn(async () => jsonResponse(LEETIFY_A));
    const { source, emitMatch } = fakeSource();
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => ({}), save: () => {} },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csrepFetchImpl: csrepFetch as unknown as typeof fetch,
      csrepDelayMs: 0,
    });

    controller.start();
    emitMatch({ map: "de_mirage", mode: "premier", phase: "live", players: [{ slot: 1, name: "PlayerA", steamId: STEAM_A, isLocal: false, side: "CT" }] });

    await vi.waitFor(() => expect(controller.state.csrep.reachable).toBe(false));
    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.status).toBe("ok"));
    expect(controller.state.lobby.rows[0]?.csrep ?? null).toBeNull();
    expect(controller.state.notice).toBeNull();
    expect(controller.state.sitesNeedingCheck).not.toContain("csrep.gg");
    controller.stop();
  });

  it("asks csrep.gg nothing when it is switched off, and again once it is back on", async () => {
    const csrepFetch = vi.fn(async () => new Response(SAMPLE_CSREP_HTML, { status: 200 }));
    const fetchImpl = vi.fn(async () => jsonResponse(LEETIFY_A));
    const { source, emitMatch } = fakeSource();
    let saved: Record<string, unknown> = { csrepEnabled: false };
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => saved, save: (st) => { saved = st as Record<string, unknown>; } },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csrepFetchImpl: csrepFetch as unknown as typeof fetch,
      csrepDelayMs: 0,
    });
    expect(controller.state.csrep.enabled).toBe(false);

    controller.start();
    emitMatch({ map: "de_mirage", mode: "premier", phase: "live", players: [{ slot: 1, name: "PlayerA", steamId: STEAM_A, isLocal: false, side: "CT" }] });
    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.status).toBe("ok"));
    expect(csrepFetch).not.toHaveBeenCalled();

    controller.setCsrepEnabled(true);
    expect(saved.csrepEnabled).toBe(true);
    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.csrep?.trustScore).toBe(99));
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
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csrepFetchImpl: csrepFetch as unknown as typeof fetch,
      csrepDelayMs: 0,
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

  it.each([["without a Leetify key", 401], ["for a player Leetify doesn't know", 404]])("shows CSRep's data when csst.at is down, %s", async (_name, leetifyStatus) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { source, emitMatch } = fakeSource();
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => ({}), save: () => {} },
      lobby: { debounceMs: 0 },
      fetchImpl: (async () => jsonResponse({ error: "no" }, leetifyStatus)) as unknown as typeof fetch,
      csrepFetchImpl: (async () => new Response(SAMPLE_CSREP_HTML)) as unknown as typeof fetch,
      csrepDelayMs: 0,
      csst: fakeSite<CsstPage>(() => missed("unavailable", "HTTP 500")),
    });
    controller.start();
    emitMatch({ map: "de_mirage", mode: "premier", phase: "live", localSteamId: null, players: [{ slot: 1, name: "PlayerA", steamId: STEAM_A, isLocal: false, side: "CT" }] });
    await vi.waitFor(() => expect(controller.state.leetify.fallback.working).toBe(false));
    await vi.waitFor(() => expect(controller.state.lobby.rows[0]).toMatchObject({ status: "ok", csrep: { trustScore: 99, bansCount: 1 } }));
    expect(controller.state.lobby.rows[0].note).toContain("csst.at не ответил: HTTP 500");
    controller.stop();
    vi.restoreAllMocks();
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
    const csrepFetch = vi.fn(async () => new Response(unratedHtml, { status: 200 }));
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "not found" }, 404));

    const { source, emitMatch } = fakeSource();
    const controller = new Controller({
      version: "1.6.1",
      source,
      store: { load: () => ({}), save: () => {} },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csrepFetchImpl: csrepFetch as unknown as typeof fetch,
      csrepDelayMs: 0,
    });

    controller.start();
    emitMatch({
      map: "de_dust2",
      mode: "retakes",
      phase: "warmup",
      players: [{ slot: 1, name: "Sorry for what?", steamId: STEAM_A, isLocal: false, side: "CT" }],
    });

    await vi.waitFor(() => expect(controller.state.lobby.rows[0]?.status).toBe("ok"));
    await vi.waitFor(() => expect(csrepFetch).toHaveBeenCalled());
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
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));

    const csrepFetch = vi.fn(async () => new Response(csrepHtml, { status: 200 }));
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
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
      store: { load: () => ({}), save: () => {} },
      lobby: { debounceMs: 0 },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      csrepFetchImpl: csrepFetch as unknown as typeof fetch,
      csrepDelayMs: 0,
      csst: csstWith(() => null, () => gate),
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

    release();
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
    const html = REAL.replace(/(<span>Match Manipulation<\/span><\/div>\s*<div><span>)No Impact/, "$1High Impact"); // \s*: Git on Windows may check the page out with CRLF
    expect(parseCsrepHtml(html, STEAM_A)?.anomalies).toContainEqual({ name: "Match Manipulation", impact: "High" });
  });

  it("is an empty list when the page has no anomaly section", () => {
    expect(parseCsrepHtml(SAMPLE_CSREP_HTML, STEAM_A)?.anomalies).toEqual([]);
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

describe("what stands behind csrep.gg's flags and bans", () => {
  const page = (o: unknown, rest = "") => `<head><meta name="steamchecker-more" content="${JSON.stringify(o).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></head>${rest}`;
  const CASE = "https://csrep.gg/overwatch/cases/c1", MATCH = "https://csrep.gg/match/m1", AT = "2026-09-30T08:00:00.000Z";

  it("reads the conviction, the FACEIT ban and the coloured numbers", () => {
    expect(parseMore(page({ convicted: true, caseUrl: CASE, faceitBan: { reason: "Smurfing" }, coloured: ["Preaim", 3] })))
      .toEqual({ convicted: { at: null }, caseUrl: CASE, faceitBan: { reason: "Smurfing", cheating: false }, coloured: ["Preaim"] });
    expect(parseMore(page({ convicted: false, faceitBan: null }))).toEqual({ convicted: null, faceitBan: null });
    expect(parseMore(page({ faceitBan: { reason: "Cheating" } })).faceitBan!.cheating).toBe(true);
    expect(parseMore(page({ convicted: true, caseUrl: "https://elsewhere.gg/overwatch/cases/c1" })).caseUrl).toBeNull();
    for (const html of ["<head></head>", page({}), page(null), page({ convicted: "x", faceitBan: 1, coloured: 2 })]) expect(parseMore(html)).toEqual({});
  });

  const convicted = page({ convicted: true, caseUrl: CASE }, SAMPLE_CSREP_HTML), theCase = `<a class="x" href="/match/m1">View match</a>`;
  const visit = (pages: Record<string, () => Response>) => {
    const f = vi.fn(async (url: string | URL | Request) => (pages[String(url)] ?? (() => new Response(convicted)))());
    return { f, s: new CsrepSite(f as unknown as typeof fetch, { delayMs: 0 }) };
  };
  const ask = async (s: CsrepSite) => (await s.lookup([STEAM_A])).get(STEAM_A) as { kind: string; unfinished?: boolean; data: { convicted?: unknown } };

  it("goes from the case to the match for the date", async () => {
    const { f, s } = visit({ [CASE]: () => new Response(theCase), [MATCH]: () => new Response(page({ playedAt: AT })) });
    const a = await ask(s);
    expect([a.data.convicted, a.unfinished]).toEqual([{ at: AT }, undefined]);
    expect(f.mock.calls.map(([u]) => String(u)).slice(1)).toEqual([CASE, MATCH]);
  });

  it("shows the player while the site is busy, goes on from where it was, and gives up in the end", async () => {
    let busy = true;
    const { f, s } = visit({ [CASE]: () => new Response(theCase), [MATCH]: () => (busy ? new Response("", { status: 429 }) : new Response(page({ playedAt: AT }))) });
    expect(await ask(s)).toMatchObject({ kind: "data", unfinished: true, data: { convicted: { at: null } } });
    busy = false;
    f.mockClear();
    expect((await ask(s)).data.convicted).toEqual({ at: AT });
    expect(f).toHaveBeenCalledTimes(1);
    const never = visit({ [CASE]: () => new Response("", { status: 500 }) }).s;
    for (let i = 0; i < 5; i++) expect((await ask(never)).unfinished).toBe(true);
    expect((await ask(never)).unfinished).toBeUndefined();
  });
});
