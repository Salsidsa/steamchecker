import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Controller, type ControllerDeps, type Settings } from "../src/main/controller";
import { ReplaySource } from "../src/main/game/replay";
import { GameSource, type AddPlayerResult, type RecordedLine } from "../src/main/game/source";
import type { LeetifyProfile } from "../src/main/leetify";
import { missed, type PlayerAnswer } from "../src/main/player-source";
import type { CsstPage } from "../src/main/csst";
import { SirenIgnoreList } from "../src/main/siren-ignore";
import type { CsstSummary, MatchState } from "../src/shared/types";
import { AVERAGE, ELEVATED } from "./profiles";
import { BLATANT, csstWith, fakeSource, STRONG } from "./sources";

// The two Steam Web API calls behind the Steam key: checking a key, and the friendship groups.
const steam = vi.hoisted(() => ({
  validateSteamKey: vi.fn(async (_key: string) => true),
  groupPlayers: vi.fn(async (ids: string[], _key: string) => ({ groups: [ids], private: [] as string[], errors: [] as string[] })),
}));
vi.mock("../src/main/steam/friends", () => steam);

// Looking a custom profile name up at Steam (the network part of adding a player by link).
const vanity = vi.hoisted(() => ({ resolveVanity: vi.fn(async (_name: string, _key: string | null, _f?: unknown): Promise<unknown> => ({ ok: true, steamId: "76561198000000009" })) }));
vi.mock("../src/main/steam/vanity", () => vanity);

// Looking the name of a player added by hand up at Steam (the network part of naming them).
const playerName = vi.hoisted(() => ({ lookupPlayerName: vi.fn(async (_steamId: string, _key: string | null, _f?: unknown): Promise<string | null> => null) }));
vi.mock("../src/main/steam/player-name", () => playerName);

/** A fake Leetify public API: profiles by SteamID64 (default: an average player), and the one key it accepts. */
function fakeLeetify() {
  const s = { lookups: [] as string[], keys: [] as (string | null)[], goodKey: "good-key" as string | null, requireKey: false,
              profiles: {} as Record<string, LeetifyProfile>, missing: new Set<string>(), down: false,
              /** Every profile request, answered or not; and the 403 for all of them that a key without access gets. */
              attempts: 0, forbidAll: false };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (s.down) throw new TypeError("fetch failed");
    const u = new URL(url);
    const key = new Headers(init?.headers).get("_leetify_key");
    if (u.pathname === "/api-key/validate") return key && key === s.goodKey ? json(200, {}) : json(401, { error: "bad key" });
    s.attempts++;
    if (s.requireKey && key !== s.goodKey) return json(401, { error: "bad key" });
    if (s.forbidAll && key !== s.goodKey) return json(403, { error: "forbidden" });
    const id = u.searchParams.get("steam64_id") ?? "";
    s.lookups.push(id);
    s.keys.push(key);
    if (s.missing.has(id)) return json(404, { error: "not found" });
    return json(200, s.profiles[id] ?? AVERAGE());
  }) as typeof fetch;
  return { s, fetchImpl };
}

const LINES: RecordedLine[] = [
  { t: 0, kind: "running", value: true },
  { t: 10, kind: "info", category: "match_info", key: "roster_0", value: JSON.stringify({ nickname: "a", steamid: "76561198000000001", team: "CT", is_local: "1" }) },
  { t: 10, kind: "info", category: "match_info", key: "roster_1", value: JSON.stringify({ nickname: "b", steamid: "76561198000000002", team: "T" }) },
];

/** A source the test drives directly. */
class FakeSource extends GameSource {
  readonly kind = "steam" as const;
  start() {}
  stop() {}
  send(m: Partial<MatchState>) {
    this.emit("match", { map: "de_dust2", mode: "competitive", phase: "warmup", localSteamId: null, players: [], ...m });
  }
}

const P = (n: number, name = `p${n}`) => ({ slot: n, name, steamId: String(76561198000000000n + BigInt(n)), side: null, isLocal: n === 0 });

function setup(settings: Settings = {}, source: GameSource = new ReplaySource(LINES), extra: Partial<ControllerDeps> = {}) {
  /** What csst.at says, by SteamID64; it is asked only when there is something here. */
  const csst: Record<string, CsstSummary> = {};
  const server = { ...fakeLeetify(), csst };
  const site = fakeSource<CsstPage>((id) => (csst[id] ? { kind: "data", data: { summary: csst[id], leetify: null } } : { kind: "nothing" }));
  let saved: Settings = settings;
  const c = new Controller({
    version: "test",
    source,
    store: { load: () => saved, save: (x) => (saved = x) },
    fetchImpl: server.fetchImpl,
    lobby: { debounceMs: 5 },
    csst: { get enabled() { return Object.keys(csst).length > 0; }, lookup: site.lookup },
    ...extra,
  });
  return { c, server, saved: () => saved };
}

describe("Controller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("looks up every player of the match on Leetify and classifies them", async () => {
    const { c, server } = setup();
    server.csst["76561198000000002"] = BLATANT;
    c.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.lobby.rows).toHaveLength(2);
    expect(server.s.lookups.sort()).toEqual(["76561198000000001", "76561198000000002"]);
    expect(c.state.lobby.rows.map((r) => r.classification)).toEqual(["NORMAL", "VERY_HIGH"]);
    expect(c.state.lobby.rows[1].detail?.source).toBe("leetify");
    expect(c.state.leetify.reachable).toBe(true);
    c.stop();
  });

  it("shows the players Leetify knows while the csst.at fallback is still working on the others", async () => {
    const src = new FakeSource();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { c, server } = setup({}, src, { csst: csstWith(() => AVERAGE(), () => gate) });
    server.s.missing.add(P(2).steamId); // not on Leetify: only csst.at may know them
    c.start();
    src.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(100);
    expect(c.state.lobby.rows.map((r) => r.status)).toEqual(["ok", "ok", "loading"]);

    release();
    await vi.advanceTimersByTimeAsync(100);
    expect(c.state.lobby.rows.map((r) => r.status)).toEqual(["ok", "ok", "ok"]);
    c.stop();
  });

  it("works without an API key, and uses the one from the environment when none is saved", async () => {
    const a = setup();
    expect(a.c.state.leetify.hasKey).toBe(false);
    a.c.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(a.server.s.keys.every((k) => k === null)).toBe(true);
    expect(a.c.state.lobby.rows[0].classification).toBe("NORMAL");
    a.c.stop();

    const b = setup({}, undefined, { envKey: "env-key" });
    expect(b.c.state.leetify.hasKey).toBe(true);
    b.c.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(new Set(b.server.s.keys)).toEqual(new Set(["env-key"]));
    b.c.stop();

    // A saved key wins over the environment.
    const d = setup({ leetifyKey: "saved-key" }, undefined, { envKey: "env-key" });
    d.c.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(new Set(d.server.s.keys)).toEqual(new Set(["saved-key"]));
    d.c.stop();
  });

  it("checks an API key with Leetify before saving it, then asks again with it", async () => {
    const { c, server, saved } = setup();
    server.s.requireKey = true;
    c.start();
    await vi.advanceTimersByTimeAsync(50);
    // Without a key Leetify is left out (csst.at answers instead): no error, but the window knows why.
    expect(c.state.lobby.error).toBeNull();
    expect(c.state.leetify.needsKey).toBe(true);
    expect(c.state.lobby.rows.every((r) => r.classification !== "NORMAL")).toBe(true);

    expect(await c.setApiKey("wrong")).toBe(false);
    expect(c.state.notice).toMatch(/не принял этот ключ API/);
    expect(saved().leetifyKey).toBeUndefined();
    expect(c.state.leetify.hasKey).toBe(false);

    expect(await c.setApiKey("  good-key ")).toBe(true);
    expect(saved().leetifyKey).toBe("good-key");
    expect(c.state.leetify.hasKey).toBe(true);
    expect(c.state.leetify.needsKey).toBe(false);
    expect(c.state.notice).toBeNull();
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.lobby.error).toBeNull();
    expect(c.state.lobby.rows.map((r) => r.classification)).toEqual(["NORMAL", "NORMAL"]);

    c.clearApiKey();
    expect(saved().leetifyKey).toBeNull();
    expect(c.state.leetify.hasKey).toBe(false);
    c.stop();
  });

  it("asks Leetify without a key once, then leaves it out until a key is saved", async () => {
    const source = new FakeSource();
    const { c, server } = setup({}, source);
    server.s.requireKey = true;
    c.start();
    source.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.lobby.error).toBeNull();
    expect(c.state.leetify.needsKey).toBe(true);
    const asked = server.s.attempts;
    expect(asked).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    source.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.s.attempts).toBe(asked);
    expect(c.state.lobby.rows.map((r) => r.status)).toEqual(["ok", "ok", "ok"]);

    source.send({ map: "de_nuke", players: [P(0), P(1), P(2)] }); // a new match: still no key, so still no Leetify
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.s.attempts).toBe(asked);

    expect(await c.setApiKey("good-key")).toBe(true); // the key fixes it, without waiting for the next match
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.lobby.error).toBeNull();
    expect(c.state.lobby.rows.map((r) => r.classification)).toEqual(["NORMAL", "NORMAL", "NORMAL"]);
    c.stop();
  });

  it("says Leetify refused the key, and still shows every player by csst.at, siren and all", async () => {
    const source = new FakeSource();
    const { c, server } = setup({ leetifyKey: "no-access" }, source);
    server.s.forbidAll = true; // 403 for everybody, and the key has never worked
    server.csst[P(1).steamId] = BLATANT;
    server.csst[P(2).steamId] = STRONG;
    c.start();
    source.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.notice).toMatch(/отклонил все запросы/);
    expect(c.state.lobby.error).toBeNull();
    expect(c.state.lobby.rows.map((r) => r.classification)).toEqual(["INSUFFICIENT_DATA", "VERY_HIGH", "HIGH"]);
    expect(c.state.alert.names).toEqual(["p1"]);
    const asked = server.s.attempts;
    source.send({ map: "de_nuke", players: [P(0), P(3), P(4)] }); // Leetify is left out a while, as without a key
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.s.attempts).toBe(asked);
    c.stop();
  });

  it("keeps the lobby, with its lookups, when the Steam key is saved or removed in the middle of a match", async () => {
    const source = new FakeSource();
    const { c, server, saved } = setup({}, source);
    c.start();
    source.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.lobby.rows.map((r) => r.classification)).toEqual(["NORMAL", "NORMAL", "NORMAL"]);
    const lookups = server.s.lookups.length;

    expect(await c.setSteamApiKey("steam-key")).toBe(true);
    expect(saved().steamApiKey).toBe("steam-key");
    expect(c.state.match).not.toBeNull();
    expect(c.state.lobby.rows.map((r) => r.classification)).toEqual(["NORMAL", "NORMAL", "NORMAL"]);
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.lobby.rows.map((r) => r.groupName)).toEqual(["3 friends", "3 friends", "3 friends"]); // grouped without a new match event

    c.clearSteamApiKey();
    expect(saved().steamApiKey).toBeNull();
    expect(c.state.lobby.rows).toHaveLength(3);
    expect(c.state.lobby.rows.map((r) => r.groupName)).toEqual([null, null, null]);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.s.lookups).toHaveLength(lookups); // Leetify wasn't asked again
    c.stop();
  });

  it("uses the Steam key saved in Settings, else STEAM_API_KEY", async () => {
    expect(setup().c.steamKey).toBeNull();
    expect(setup({}, undefined, { steamApiKey: "env-key" }).c.steamKey).toBe("env-key");
    const { c } = setup({ steamApiKey: "saved-key" }, undefined, { steamApiKey: "env-key" });
    expect(c.steamKey).toBe("saved-key");
    expect(await c.setSteamApiKey("new-key")).toBe(true);
    expect(c.steamKey).toBe("new-key"); // read at once, so the friend names don't go on with the old key
  });

  it("goes on with STEAM_API_KEY when the Steam key saved in Settings is removed, as the Leetify key does", async () => {
    const source = new FakeSource();
    const { c, saved } = setup({ steamApiKey: "saved-key" }, source, { steamApiKey: "env-key" });
    c.start();
    source.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(50);
    expect(steam.groupPlayers.mock.calls.at(-1)?.[1]).toBe("saved-key");

    c.clearSteamApiKey();
    expect(saved().steamApiKey).toBeNull();
    expect(c.state.steam.hasKey).toBe(true); // the environment's key is still in use
    await vi.advanceTimersByTimeAsync(50);
    expect(steam.groupPlayers.mock.calls.at(-1)?.[1]).toBe("env-key");
    expect(c.state.lobby.rows.map((r) => r.groupName)).toEqual(["3 friends", "3 friends", "3 friends"]);
    c.stop();
  });

  it("says there is no Steam key once the saved one is removed and there is no STEAM_API_KEY either", async () => {
    const { c } = setup({ steamApiKey: "saved-key" });
    expect(c.state.steam.hasKey).toBe(true);
    c.clearSteamApiKey();
    expect(c.state.steam.hasKey).toBe(false);
    expect(c.steamKey).toBeNull();
  });

  it("looks a custom profile name up with the Steam key in use, STEAM_API_KEY included", async () => {
    vanity.resolveVanity.mockClear();
    const { c } = setup({}, new FakeSource(), { steamApiKey: "env-key" });
    await c.addPlayer("https://steamcommunity.com/id/someone");
    expect(vanity.resolveVanity.mock.calls[0].slice(0, 2)).toEqual(["someone", "env-key"]);
    expect(await c.setSteamApiKey("saved-key")).toBe(true);
    await c.addPlayer("https://steamcommunity.com/id/someone");
    expect(vanity.resolveVanity.mock.calls[1].slice(0, 2)).toEqual(["someone", "saved-key"]);
  });

  it("shows one unreadable profile as that player's answer, without failing the lobby or asking again and again", async () => {
    const source = new FakeSource();
    const { c, server } = setup({}, source);
    server.s.profiles[P(1).steamId] = { ...AVERAGE(), bans: "none" } as unknown as LeetifyProfile; // bans has to be a list
    c.start();
    source.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(60_000); // four of the 15 s retries the lobby used to make
    expect(c.state.lobby.rows.map((r) => [r.status, r.classification])).toEqual([["ok", "NORMAL"], ["ok", "INSUFFICIENT_DATA"], ["ok", "NORMAL"]]);
    expect(server.s.lookups).toHaveLength(3); // each player once
    c.stop();
  });

  it("tells the user the Steam key is invalid when Steam answers 403 to the friend lists", async () => {
    const real = await vi.importActual<typeof import("../src/main/steam/friends")>("../src/main/steam/friends");
    steam.groupPlayers.mockImplementationOnce((ids, key) => real.groupPlayers(ids, key)); // the real thing, over a stubbed network
    const steamApi = vi.fn(async () => new Response("<html><body>Forbidden</body></html>", { status: 403 }));
    vi.stubGlobal("fetch", steamApi);
    try {
      const source = new FakeSource();
      const { c } = setup({ steamApiKey: "bad-key" }, source);
      c.start();
      source.send({ players: [P(0), P(1)] });
      await vi.advanceTimersByTimeAsync(20_000); // longer than any retrying could take for two players
      expect(c.state.notice).toBe("Ключ Steam Web API неверный или не задан.");
      expect(steamApi).toHaveBeenCalledTimes(1);
      c.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("clears the Steam key notice when a valid Steam key is saved, whichever way the notice came up", async () => {
    // A key that fails the check on saving.
    const a = setup();
    steam.validateSteamKey.mockResolvedValueOnce(false);
    expect(await a.c.setSteamApiKey("bad")).toBe(false);
    expect(a.c.state.notice).toMatch(/Ключ Steam Web API неверный/);
    expect(await a.c.setSteamApiKey("good")).toBe(true);
    expect(a.c.state.notice).toBeNull();

    // A saved key that Steam turns down in the middle of a match.
    const source = new FakeSource();
    const b = setup({ steamApiKey: "stale" }, source);
    steam.groupPlayers.mockRejectedValueOnce(new Error("Steam API key invalid or missing: forbidden"));
    b.c.start();
    source.send({ players: [P(0), P(1)] });
    await vi.advanceTimersByTimeAsync(50);
    expect(b.c.state.notice).toMatch(/Ключ Steam Web API неверный/);
    expect(await b.c.setSteamApiKey("fresh")).toBe(true);
    expect(b.c.state.notice).toBeNull();
    await vi.advanceTimersByTimeAsync(50); // the lobby groups with the new key, without a new complaint
    expect(b.c.state.notice).toBeNull();
    expect(b.c.state.lobby.rows.map((r) => r.groupName)).toEqual(["2 friends", "2 friends"]);
    b.c.stop();
  });

  it("doesn't save a key when Leetify can't be reached to check it", async () => {
    const { c, server, saved } = setup();
    server.s.down = true;
    expect(await c.setApiKey("good-key")).toBe(false);
    expect(c.state.notice).toMatch(/Не удалось проверить ключ/);
    expect(saved().leetifyKey).toBeUndefined();
  });

  it("doesn't save a Steam key when Steam can't be reached to check it, and says so", async () => {
    const { c, saved } = setup();
    steam.validateSteamKey.mockRejectedValueOnce(new Error("fetch failed"));
    expect(await c.setSteamApiKey("steam-key")).toBe(false);
    expect(c.state.notice).toMatch(/Не удалось проверить ключ у Steam: fetch failed/);
    expect(saved().steamApiKey).toBeUndefined();
    expect(c.state.steam.hasKey).toBe(false);

    expect(await c.setSteamApiKey("steam-key")).toBe(true); // Steam is back
    expect(saved().steamApiKey).toBe("steam-key");
    expect(c.state.notice).toBeNull();
  });

  it("shows when Leetify can't be reached, and recovers", async () => {
    const { c, server } = setup({}, undefined, { lobby: { debounceMs: 5, retryMs: 1000 } });
    server.s.down = true;
    c.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.leetify.reachable).toBe(false);
    expect(c.state.lobby.rows[0].status).toBe("error");
    server.s.down = false;
    await vi.advanceTimersByTimeAsync(1100);
    expect(c.state.leetify.reachable).toBe(true);
    expect(c.state.lobby.rows[0].classification).toBe("NORMAL");
    c.stop();
  });

  it("shows when csst.at can't be used, why, and when it recovers by itself", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let answer: PlayerAnswer<CsstPage> = missed("unavailable", "HTTP 500");
    const csst = fakeSource<CsstPage>(() => answer);
    const src = new FakeSource();
    const { c, server } = setup({}, src, { csst });
    c.start();
    expect(c.state.leetify.fallback).toEqual({ working: null, reason: null }); // not asked yet: no accusation
    src.send({ players: [P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.leetify.fallback).toEqual({ working: false, reason: "Причина: HTTP 500." });
    expect(c.state.lobby.rows.map((r) => r.classification)).toEqual(["NORMAL", "NORMAL"]); // Leetify's answers stand

    // The match goes on; three minutes later csst.at is back, and the rows get its data without anybody asking for it.
    answer = { kind: "data", data: { summary: { premier: 18500 } as CsstPage["summary"], leetify: null } };
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    src.send({ players: [P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.lobby.rows.map((r) => r.csst?.premier)).toEqual([18500, 18500]);
    expect(c.state.leetify.fallback).toEqual({ working: true, reason: null });

    const asked = csst.calls.length, leetify = server.s.lookups.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    src.send({ players: [P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(50);
    expect([csst.calls.length, server.s.lookups.length]).toEqual([asked, leetify]); // and now it is settled
    c.stop();
  });

  it("offers Cloudflare's check for csst.at when that is what it wants, until it answers again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let answer: PlayerAnswer<CsstPage> = missed("check", "нужна проверка Cloudflare");
    const src = new FakeSource();
    const { c } = setup({}, src, { csst: fakeSource<CsstPage>(() => answer) });
    c.start();
    src.send({ players: [P(1)] });
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.sitesNeedingCheck).toEqual(["csst.at"]);
    answer = { kind: "data", data: { summary: { premier: 18500 } as CsstPage["summary"], leetify: null } };
    c.siteVerified("csst.at"); // the person passed it: no waiting for the three minutes
    await vi.advanceTimersByTimeAsync(50);
    expect(c.state.sitesNeedingCheck).toEqual([]);
    expect(c.state.lobby.rows[0].csst?.premier).toBe(18500);
    c.stop();
  });

  it("builds Leetify profile links only for Steam IDs", async () => {
    const { c } = setup();
    expect(c.playerUrl("76561198000000002")).toBe("https://leetify.com/app/profile/76561198000000002");
    expect(c.playerUrl("../evil")).toBeNull();
  });

  it("goes off for the worst class only, unless Settings say for HIGH too", async () => {
    const src = new FakeSource();
    const { c, server } = setup({}, src);
    server.csst[P(2).steamId] = STRONG;
    c.start();
    src.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.lobby.rows[2].classification).toBe("HIGH");
    expect(c.state.alert.seq).toBe(0);
    c.setSirenThreshold("high");
    expect(c.state.alert).toEqual({ seq: 1, names: ["p2"] });
    c.stop();
  });

  it("raises the siren once per flagged player per match, unless turned off", async () => {
    const src = new FakeSource();
    const { c, server, saved } = setup({}, src);
    server.csst[P(2).steamId] = BLATANT;
    c.start();
    await vi.advanceTimersByTimeAsync(20);

    src.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.alert).toEqual({ seq: 1, names: ["p2"] });

    src.send({ players: [P(0), P(1), P(2), P(3)] }); // more players found: no second siren for p2
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.alert.seq).toBe(1);

    src.send({ map: null, players: [] }); // back to the menu, then a new match with the same player
    src.send({ map: "de_nuke", players: [P(0), P(2)] });
    await vi.advanceTimersByTimeAsync(20);
    expect(c.state.alert.seq).toBe(2);

    c.setSiren(false);
    expect(saved().siren).toBe(false);
    src.send({ map: null, players: [] });
    src.send({ map: "de_inferno", players: [P(0), P(2)] });
    await vi.advanceTimersByTimeAsync(20);
    expect(c.state.alert.seq).toBe(2);
    c.testSiren();
    expect(c.state.alert.seq).toBe(3);
    c.stop();
  });

  it("doesn't use up a flagged player's siren while it is off: turning it on mid-match sounds it once", async () => {
    const src = new FakeSource();
    const { c, server } = setup({ siren: false }, src);
    server.csst[P(2).steamId] = BLATANT;
    c.start();
    await vi.advanceTimersByTimeAsync(20);
    src.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.lobby.rows.find((r) => r.name === "p2")?.classification).toBe("VERY_HIGH");
    expect(c.state.alert.seq).toBe(0); // off: silent

    c.setSiren(true); // p2 is flagged and the siren never went off for them
    expect(c.state.alert).toEqual({ seq: 1, names: ["p2"] });

    src.send({ players: [P(0), P(1), P(2), P(3)] });
    await vi.advanceTimersByTimeAsync(900);
    c.setSiren(false);
    c.setSiren(true);
    expect(c.state.alert.seq).toBe(1); // once per player per match, as ever
    c.stop();
  });

  describe("stopped and started again", () => {
    it("looks the lobby up again after the restart, and doesn't listen to the source while it is stopped", async () => {
      const src = new FakeSource();
      const { c, server } = setup({}, src);
      server.csst[P(2).steamId] = BLATANT;
      c.start();
      await vi.advanceTimersByTimeAsync(20);
      src.send({ players: [P(0), P(1), P(2)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.lobby.rows.map((r) => [r.name, r.classification])).toEqual([["p0", "NORMAL"], ["p1", "NORMAL"], ["p2", "VERY_HIGH"]]);
      expect(src.listenerCount("match")).toBe(1);

      c.stop();
      expect(src.listenerCount("match")).toBe(0);
      src.send({ map: "de_nuke", players: [P(0), P(1)] }); // said while stopped: nobody is listening
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.match?.map).toBe("de_dust2");

      c.start();
      expect(src.listenerCount("match")).toBe(1);
      server.s.lookups.length = 0;
      src.send({ players: [P(0), P(1), P(2), P(3)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.lobby.rows.map((r) => [r.name, r.classification])).toEqual([["p0", "NORMAL"], ["p1", "NORMAL"], ["p2", "VERY_HIGH"], ["p3", "NORMAL"]]);
      expect(server.s.lookups.sort()).toEqual([0, 1, 2, 3].map((n) => P(n).steamId)); // a new lobby: everybody is asked about again
      c.stop();
    });

    it("keeps one set of listeners when started twice in a row", () => {
      const src = new FakeSource();
      const { c } = setup({}, src);
      c.start();
      c.start();
      expect(src.listenerCount("match")).toBe(1);
      c.stop();
      c.stop();
      expect(src.listenerCount("match")).toBe(0);
    });

    it("gives the new lobby the Steam key in use at the restart", async () => {
      const src = new FakeSource();
      const { c } = setup({}, src);
      c.start();
      c.stop();
      await c.setSteamApiKey("steam-key"); // saved while stopped
      c.start();
      steam.groupPlayers.mockClear();
      src.send({ players: [P(0), P(1), P(2)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(steam.groupPlayers).toHaveBeenCalled();
      expect(steam.groupPlayers.mock.calls[0][1]).toBe("steam-key");
      c.stop();
    });
  });

  describe("the siren ignore list", () => {
    it("keeps a listed player out of the siren, and the siren still goes off for the others", async () => {
      const src = new FakeSource();
      const ignored = new Set([P(2).steamId]);
      const { c, server } = setup({}, src, { sirenIgnore: () => ignored });
      server.csst[P(2).steamId] = BLATANT;
      server.csst[P(3).steamId] = BLATANT;
      c.start();
      await vi.advanceTimersByTimeAsync(20);

      src.send({ players: [P(0), P(1), P(2), P(3)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.alert).toEqual({ seq: 1, names: ["p3"] }); // p2 is flagged but not announced
      expect(c.state.lobby.rows.find((r) => r.steamId === P(2).steamId)?.classification).toBe("VERY_HIGH");
      c.testSiren();
      expect(c.state.alert.seq).toBe(2); // the test button doesn't look at the list
      c.stop();
    });

    it("stays quiet when the only flagged player is listed", async () => {
      const src = new FakeSource();
      const { c, server } = setup({}, src, { sirenIgnore: () => new Set([P(2).steamId]) });
      server.csst[P(2).steamId] = BLATANT;
      c.start();
      await vi.advanceTimersByTimeAsync(20);
      src.send({ players: [P(0), P(1), P(2)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.alert.seq).toBe(0);
      c.stop();
    });

    it("lets the siren go off for a player once they come off the list, as the list is read again", async () => {
      const src = new FakeSource();
      const ignored = new Set([P(2).steamId]);
      const { c, server } = setup({}, src, { sirenIgnore: () => ignored });
      server.csst[P(2).steamId] = BLATANT;
      c.start();
      await vi.advanceTimersByTimeAsync(20);
      src.send({ players: [P(0), P(1), P(2)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.alert.seq).toBe(0);

      ignored.clear(); // the person edited the file; the next update checks again
      src.send({ players: [P(0), P(1), P(2), P(3)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.alert).toEqual({ seq: 1, names: ["p2"] });
      c.stop();
    });

    it("works when the siren is off, and doesn't use up the announcement of a player it skipped", async () => {
      const src = new FakeSource();
      const ignored = new Set([P(2).steamId]);
      const { c, server } = setup({ siren: false }, src, { sirenIgnore: () => ignored });
      server.csst[P(2).steamId] = BLATANT;
      c.start();
      await vi.advanceTimersByTimeAsync(20);
      src.send({ players: [P(0), P(1), P(2)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.alert.seq).toBe(0);
      c.setSiren(true);
      ignored.clear();
      src.send({ players: [P(0), P(1), P(2), P(3)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(c.state.alert.seq).toBe(1);
      c.stop();
    });

    it("follows the file as the person edits it during a match", async () => {
      const dir = mkdtempSync(join(tmpdir(), "cs2clean-siren-"));
      try {
        const file = join(dir, "siren-ignore.txt");
        writeFileSync(file, `# friends\n${P(2).steamId}   # p2\n`);
        const list = new SirenIgnoreList(file, () => {});
        const src = new FakeSource();
        const { c, server } = setup({}, src, { sirenIgnore: () => list.ids() });
        server.csst[P(2).steamId] = BLATANT;
        c.start();
        await vi.advanceTimersByTimeAsync(20);
        src.send({ players: [P(0), P(1), P(2)] });
        await vi.advanceTimersByTimeAsync(900);
        expect(c.state.alert.seq).toBe(0); // listed in the file

        writeFileSync(file, "# nobody now\n"); // the person takes them off
        src.send({ players: [P(0), P(1), P(2), P(3)] });
        await vi.advanceTimersByTimeAsync(900);
        expect(c.state.alert).toEqual({ seq: 1, names: ["p2"] });
        c.stop();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("is asked only when the siren is about to go off, not at every update", async () => {
      const src = new FakeSource();
      const asked = vi.fn(() => new Set<string>());
      const { c, server } = setup({}, src, { sirenIgnore: asked });
      server.csst[P(2).steamId] = BLATANT;
      c.start();
      await vi.advanceTimersByTimeAsync(20);
      src.send({ players: [P(0), P(1)] }); // nobody flagged
      await vi.advanceTimersByTimeAsync(900);
      expect(asked).not.toHaveBeenCalled();
      src.send({ players: [P(0), P(1), P(2)] });
      await vi.advanceTimersByTimeAsync(900);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(c.state.alert.seq).toBe(1);
      c.stop();
    });
  });

  it("doesn't start a new match, or sound the siren again, when the map name arrives after the roster", async () => {
    const src = new FakeSource();
    const { c, server } = setup({}, src);
    server.csst[P(2).steamId] = BLATANT;
    c.start();
    await vi.advanceTimersByTimeAsync(20);

    // The players are found in Steam's list before the game-state feed has said which map this is.
    src.send({ map: null, mode: null, players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.alert).toEqual({ seq: 1, names: ["p2"] });
    src.send({ map: "de_mirage", mode: "competitive", players: [P(0), P(1), P(2)] }); // the same match, now with a map
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.alert.seq).toBe(1);
    c.stop();
  });

  it("starts a new match when another lobby fills the same map: a player announced before is announced again", async () => {
    const src = new FakeSource();
    const { c, server } = setup({}, src);
    server.csst[P(2).steamId] = BLATANT;
    c.start();
    await vi.advanceTimersByTimeAsync(20);
    src.send({ players: [P(0), P(1), P(2)] });
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.alert.seq).toBe(1);

    src.send({ players: [P(0), P(1), P(2), P(3)] }); // the same lobby gains a player: still this match
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.alert.seq).toBe(1);
    src.send({ players: [P(0), P(5), P(6)] });       // same map and mode, nobody from before: the next game
    await vi.advanceTimersByTimeAsync(900);
    src.send({ players: [P(0), P(2), P(7)] });       // and one more, with the flagged player in it
    await vi.advanceTimersByTimeAsync(900);
    expect(c.state.alert).toEqual({ seq: 2, names: ["p2"] });
    c.stop();
  });

  it("looks up only the first 10 players of a 12-player lobby", async () => {
    const src = new FakeSource();
    const { c, server } = setup({}, src);
    c.start();
    await vi.advanceTimersByTimeAsync(20);
    src.send({ players: Array.from({ length: 12 }, (_, i) => P(i)) });
    await vi.advanceTimersByTimeAsync(900);
    expect(server.s.lookups).toHaveLength(10);
    expect(new Set(server.s.lookups)).toEqual(new Set(Array.from({ length: 10 }, (_, i) => P(i).steamId)));
    const rows = c.state.lobby.rows;
    expect(rows.slice(10).map((r) => r.status)).toEqual(["skipped", "skipped"]);
    expect(rows.slice(0, 10).every((r) => r.classification === "NORMAL")).toBe(true);
    c.stop();
  });

  it("turns starting with Windows on and off where it's offered", () => {
    expect(setup().c.state.startWithWindows).toBeNull();
    let on = false;
    const { c } = setup({}, undefined, { startup: { get: () => on, set: (v) => (on = v) } });
    expect(c.state.startWithWindows).toBe(false);
    c.setStartWithWindows(true);
    expect(on).toBe(true);
    expect(c.state.startWithWindows).toBe(true);
  });

  describe("updates", () => {
    it("starts with nothing checked, and passes on what the updater says", () => {
      const { c } = setup();
      expect(c.state.update).toEqual({ state: "idle", version: null, percent: null, error: null, checkedAt: null, autoInstall: true });
      let published = 0;
      c.on("state", () => published++);
      c.setUpdateStatus({ state: "ready", version: "1.0.1", percent: 100, error: null, checkedAt: 5, autoInstall: true });
      expect(c.state.update).toEqual({ state: "ready", version: "1.0.1", percent: 100, error: null, checkedAt: 5, autoInstall: true });
      expect(published).toBe(1);
    });
  });

  it("has no Steam-overlay address until the local server has one, then shows it", () => {
    const { c } = setup();
    expect(c.state.webOverlayUrl).toBeNull();
    c.setWebOverlayUrl("http://127.0.0.1:37216/abc/");
    expect(c.state.webOverlayUrl).toBe("http://127.0.0.1:37216/abc/");
  });

  describe("players met before, friends, and who is missing", () => {
    const book = (known: Record<string, { times: number; last: number }>) => ({ seen: vi.fn(), forget: vi.fn(), before: (id: string) => known[id] ?? null });

    it("says on the row how often and when a player was met, but not for a friend or for us", () => {
      const src = new FakeSource();
      const encounters = book({ [P(0).steamId]: { times: 9, last: 1 }, [P(1).steamId]: { times: 2, last: 5 }, [P(2).steamId]: { times: 57, last: 7 } });
      const { c } = setup({}, src, { encounters });
      c.start();
      src.send({ players: [P(0), P(1), { ...P(2), friend: true }, P(3)], missing: { count: 6, of: 9 } });
      expect(c.state.lobby.rows.map((r) => r.met ?? null)).toEqual([null, { times: 2, last: 5 }, null, null]);
      expect(c.state.lobby.rows.map((r) => !!r.friend)).toEqual([false, false, true, false]);
      expect(c.state.match?.missing).toEqual({ count: 6, of: 9 });
      expect(encounters.seen).toHaveBeenCalledTimes(1);
      c.stop();
    });

    it("puts us and our friends last in csrep.gg's queue", async () => {
      const src = new FakeSource();
      const asked: string[] = [];
      const csrepFetchImpl = (async (url: string) => { asked.push(/\d{17}/.exec(String(url))![0]); return new Response("Player not found", { status: 404 }); }) as unknown as typeof fetch;
      const { c } = setup({}, src, { csrepFetchImpl, csrepDelayMs: 0 });
      c.start();
      src.send({ localSteamId: P(0).steamId, players: [P(0), { ...P(1), friend: true }, P(2), P(3)] });
      await vi.advanceTimersByTimeAsync(200);
      expect([asked.slice(0, 2).sort(), asked.slice(2).sort()]).toEqual([[P(2).steamId, P(3).steamId], [P(0).steamId, P(1).steamId]]);
      c.stop();
    });

    it("puts a match in the history once it is over", async () => {
      const dir = mkdtempSync(join(tmpdir(), "sc-controller-"));
      const src = new FakeSource();
      const { c } = setup({}, src, { historyFile: join(dir, "history.json") });
      c.start();
      src.send({ map: "de_nuke", mode: "premier", localSteamId: P(0).steamId, players: [P(0), P(1), P(2)] });
      await vi.advanceTimersByTimeAsync(200);
      expect(c.state.history).toEqual([]);
      src.send({ map: null, mode: null, players: [] });
      expect(c.state.history.map((m) => m.map)).toEqual(["de_nuke"]);
      expect(c.pastMatch(c.state.history[0].id)!.then.map((r) => r.name)).toEqual(["p0", "p1", "p2"]);
      expect(c.pastMatch("1")).toBeNull();
      c.stop();
      rmSync(dir, { recursive: true, force: true });
    });

    it("counts matches, not players checked by hand with no match on", () => {
      const src = new FakeSource();
      const encounters = book({});
      const { c } = setup({}, src, { encounters });
      c.start();
      src.send({ map: null, mode: null, players: [{ ...P(1), via: "manual" }] });
      expect(encounters.seen).not.toHaveBeenCalled();
      c.removePlayer(P(1).steamId);
      expect(encounters.forget).toHaveBeenCalledWith(P(1).steamId);
      c.stop();
    });
  });

  describe("a profile opened in Steam's overlay", () => {
    class RoomySource extends FakeSource {
      added: string[] = [];
      room = true;
      hasRoomFor() { return this.room; }
      addPlayer(steamId: string): AddPlayerResult { this.added.push(steamId); return "added"; }
    }
    const ID = "76561198000000007";

    it("adds that player when one is missing, and says nothing about it", async () => {
      const src = new RoomySource();
      const { c } = setup({ steamApiKey: "steam-key" }, src);
      c.start();
      c.state.notice = "an older notice";
      await c.profileOpened(`https://steamcommunity.com/profiles/${ID}/`);
      await c.profileOpened("https://steamcommunity.com/id/some_name/");
      expect(src.added).toEqual([ID, "76561198000000009"]);
      expect(c.state.notice).toBe("an older notice");
      c.stop();
    });

    it("does nothing, and asks Steam nothing, when nobody is missing", async () => {
      const src = new RoomySource();
      src.room = false;
      const { c } = setup({}, src);
      c.start();
      vanity.resolveVanity.mockClear();
      await c.profileOpened(`https://steamcommunity.com/profiles/${ID}/`);
      await c.profileOpened("https://steamcommunity.com/id/some_name/");
      expect(src.added).toEqual([]);
      expect(vanity.resolveVanity).not.toHaveBeenCalled();
      c.stop();
    });

    it("stays quiet about a name Steam doesn't know, and after it was stopped", async () => {
      const src = new RoomySource();
      const { c } = setup({}, src);
      c.start();
      vanity.resolveVanity.mockResolvedValueOnce({ ok: false, reason: "not-found" });
      await c.profileOpened("https://steamcommunity.com/id/nobody_here/");
      c.stop();
      await c.profileOpened(`https://steamcommunity.com/profiles/${ID}/`);
      expect(src.added).toEqual([]);
      expect(c.state.notice).toBeNull();
    });
  });

  describe("adding a player by hand", () => {
    class ManualSource extends FakeSource {
      added: string[] = [];
      result: AddPlayerResult = "added";
      removed: string[] = [];
      named: [string, string][] = [];
      addPlayer(steamId: string): AddPlayerResult {
        this.added.push(steamId);
        return this.result;
      }
      setPlayerName(steamId: string, name: string): boolean {
        this.named.push([steamId, name]);
        return true;
      }
      removePlayer(steamId: string): boolean {
        this.removed.push(steamId);
        return true;
      }
    }
    const ID = "76561198000000007";

    it("adds a SteamID64, SteamID2 or profile link to the match, and clears an old notice", async () => {
      const src = new ManualSource();
      const { c } = setup({}, src);
      c.start();
      c.state.notice = "old";
      expect(await c.addPlayer(ID)).toBe(true);
      expect(await c.addPlayer(`https://steamcommunity.com/profiles/${ID}`)).toBe(true);
      expect(await c.addPlayer("STEAM_0:1:19867136")).toBe(true);
      expect(src.added).toEqual([ID, ID, "76561198000000001"]);
      expect(c.state.notice).toBeNull();
      c.stop();
    });

    it("says why when the text names no player, or the source won't take one", async () => {
      const src = new ManualSource();
      const { c } = setup({}, src);
      c.start();
      expect(await c.addPlayer("not a player")).toBe(false);
      expect(c.state.notice).toMatch(/не SteamID64/);
      expect(src.added).toEqual([]);

      for (const [result, text] of [["duplicate", /уже в списке/], ["full", /не больше 5 игроков/]] as const) {
        src.result = result;
        expect(await c.addPlayer(ID)).toBe(false);
        expect(c.state.notice).toMatch(text);
      }
      c.stop();

      const replay = setup({}).c; // a replay can't add players
      replay.start();
      expect(await replay.addPlayer(ID)).toBe(false);
      expect(replay.state.notice).toMatch(/не позволяет добавлять игроков/);
      replay.stop();
    });

    it("looks a custom profile name up at Steam, with the Steam key when there is one", async () => {
      const src = new ManualSource();
      const { c } = setup({ steamApiKey: "steam-key" }, src);
      c.start();
      vanity.resolveVanity.mockClear();
      expect(await c.addPlayer("https://steamcommunity.com/id/some_name")).toBe(true);
      expect(vanity.resolveVanity.mock.calls[0].slice(0, 2)).toEqual(["some_name", "steam-key"]);
      expect(src.added).toEqual(["76561198000000009"]);

      vanity.resolveVanity.mockResolvedValueOnce({ ok: false, reason: "not-found" });
      expect(await c.addPlayer("https://steamcommunity.com/id/nobody_here")).toBe(false);
      expect(c.state.notice).toMatch(/нет профиля «nobody_here»/);
      vanity.resolveVanity.mockResolvedValueOnce({ ok: false, reason: "unreachable" });
      expect(await c.addPlayer("https://steamcommunity.com/id/some_name")).toBe(false);
      expect(c.state.notice).toMatch(/Попробуйте SteamID64/);
      expect(src.added).toEqual(["76561198000000009"]); // nothing was added by the failures
      c.stop();
    });

    describe("naming them", () => {
      beforeEach(() => playerName.lookupPlayerName.mockReset().mockResolvedValue(null));
      const lastLookup = () => playerName.lookupPlayerName.mock.calls.at(-1)?.slice(0, 2);

      it("looks the name up with the Steam key when there is one, and puts it on the player", async () => {
        const src = new ManualSource();
        const { c } = setup({ steamApiKey: "steam-key" }, src);
        c.start();
        playerName.lookupPlayerName.mockResolvedValueOnce("Some Name");
        expect(await c.addPlayer(ID)).toBe(true); // doesn't wait for the name
        await vi.advanceTimersByTimeAsync(10);
        expect(lastLookup()).toEqual([ID, "steam-key"]);
        expect(src.named).toEqual([[ID, "Some Name"]]);
        c.stop();
      });

      it("asks without a key when there is none, which is the mini-profile page's cue", async () => {
        const src = new ManualSource();
        const { c } = setup({}, src);
        c.start();
        await c.addPlayer(ID);
        await vi.advanceTimersByTimeAsync(10);
        expect(lastLookup()).toEqual([ID, null]);
        c.stop();
      });

      it("uses a Steam key from the environment too", async () => {
        const src = new ManualSource();
        const { c } = setup({}, src, { steamApiKey: "env-key" });
        c.start();
        await c.addPlayer(ID);
        await vi.advanceTimersByTimeAsync(10);
        expect(lastLookup()).toEqual([ID, "env-key"]);
        c.stop();
      });

      it("names a player added by profile link by the ID the link turned out to be", async () => {
        const src = new ManualSource();
        const { c } = setup({}, src);
        c.start();
        playerName.lookupPlayerName.mockResolvedValueOnce("Linked Name");
        await c.addPlayer("https://steamcommunity.com/id/some_name");
        await vi.advanceTimersByTimeAsync(10);
        expect(src.named).toEqual([["76561198000000009", "Linked Name"]]);
        c.stop();
      });

      it("leaves the name alone when Steam can't say, or the lookup fails", async () => {
        const src = new ManualSource();
        const { c } = setup({}, src);
        c.start();
        await c.addPlayer(ID); // null by default
        playerName.lookupPlayerName.mockRejectedValueOnce(new Error("boom"));
        await c.addPlayer(ID);
        await vi.advanceTimersByTimeAsync(10);
        expect(playerName.lookupPlayerName).toHaveBeenCalledTimes(2);
        expect(src.named).toEqual([]);
        expect(c.state.notice).toBeNull();
        c.stop();
      });

      it("doesn't look for a name when nobody was added", async () => {
        const src = new ManualSource();
        const { c } = setup({}, src);
        c.start();
        await c.addPlayer("not a player");
        for (const result of ["duplicate", "full", "unsupported"] as const) {
          src.result = result;
          await c.addPlayer(ID);
        }
        await vi.advanceTimersByTimeAsync(10);
        expect(playerName.lookupPlayerName).not.toHaveBeenCalled();
        c.stop();
      });

      it("drops a name that arrives after the controller was stopped", async () => {
        const src = new ManualSource();
        const { c } = setup({}, src);
        c.start();
        let arrive!: (name: string) => void;
        playerName.lookupPlayerName.mockReturnValueOnce(new Promise<string>((r) => (arrive = r)));
        await c.addPlayer(ID);
        c.stop();
        arrive("Late Name");
        await vi.advanceTimersByTimeAsync(10);
        expect(src.named).toEqual([]);
      });
    });

    it("lists added players with no match behind them as a list of their own: no match, no siren", async () => {
      const src = new FakeSource();
      const { c, server } = setup({}, src);
      server.csst[P(3).steamId] = BLATANT;
      c.start();
      src.send({ players: [{ ...P(3), via: "manual" }] }); // what the source announces in the menu or with CS2 closed
      await vi.advanceTimersByTimeAsync(100);
      expect(c.state.match).toBeNull();
      expect(c.state.lobby.rows.map((r) => [r.steamId, r.classification])).toEqual([[P(3).steamId, "VERY_HIGH"]]);
      expect(c.state.alert.seq).toBe(0);

      src.send({ players: [P(0), P(1), { ...P(3), via: "manual" }] }); // a match begins: now it is one, and the siren is on
      await vi.advanceTimersByTimeAsync(100);
      expect(c.state.match).not.toBeNull();
      expect(c.state.alert.seq).toBe(1);
      c.stop();
    });

    it("takes an added player off the list through the source", () => {
      const src = new ManualSource();
      const { c } = setup({}, src);
      c.start();
      c.removePlayer(ID);
      expect(src.removed).toEqual([ID]);
      c.stop();
    });

    it("checks an added player on Leetify like anyone else, siren included", async () => {
      const src = new FakeSource();
      const { c, server } = setup({}, src);
      server.csst[P(3).steamId] = BLATANT;
      c.start();
      src.send({ players: [P(0), P(3)] }); // what the source announces once a player was added
      await vi.advanceTimersByTimeAsync(100);
      expect(c.state.lobby.rows.map((r) => r.classification)).toEqual(["NORMAL", "VERY_HIGH"]);
      expect(c.state.alert.seq).toBe(1);
      c.stop();
    });
  });

  it("passes on that a map has no players list, even with nobody in the lobby", async () => {
    const src = new FakeSource();
    const { c } = setup({}, src);
    c.start();
    expect(c.state.game.rosterUnavailable).toBe(false);
    src.send({ players: [], rosterUnavailable: true });
    expect(c.state.game.rosterUnavailable).toBe(true);
    expect(c.state.match).toBeNull(); // still no lobby to show
    src.send({ players: [P(0), P(1)], rosterUnavailable: true });
    expect(c.state.game.rosterUnavailable).toBe(true);
    expect(c.state.match).not.toBeNull();
    src.send({ players: [] });
    expect(c.state.game.rosterUnavailable).toBe(false);
    c.stop();
  });
});
