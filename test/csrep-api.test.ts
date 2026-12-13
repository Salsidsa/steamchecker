import { describe, expect, it, vi } from "vitest";
import { fetchCsrepApi, profileFromApi, type CsrepApiPlayer } from "../src/main/csrep-api";

const A = "76561198000000201";
const B = "76561198000000202";

const PLAYER: CsrepApiPlayer = {
  id: A,
  name: "someone",
  steam_level: 42,
  steam_created_at: "2015-03-01T00:00:00Z",
  cs2_hours: 1383.5,
  inventory_value: 701.2,
  reputation: { trust_score: 87 },
  autoflag: null,
  bans: [],
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

describe("profileFromApi", () => {
  it("reads hours, inventory, trust and a clean record", () => {
    expect(profileFromApi(PLAYER)).toMatchObject({
      steamId: A, trustScore: 87, bansCount: 0, flagsCount: 0, cs2Hours: 1383.5, inventoryUsd: 701.2,
    });
  });

  it("counts bans and an autoflag", () => {
    const p = profileFromApi({ ...PLAYER, bans: [{ source: "STEAM", type: "VAC" }, { source: "FACEIT", type: "BAN" }], autoflag: { id: "f1" } });
    expect(p).toMatchObject({ bansCount: 2, flagsCount: 1 });
  });

  it("takes a 0-1 trust as a percentage, and finds it under the names the API may use", () => {
    expect(profileFromApi({ ...PLAYER, reputation: { trust: 0.42 } }).trustScore).toBe(42);
    expect(profileFromApi({ ...PLAYER, reputation: { score: 64 } }).trustScore).toBe(64);
    expect(profileFromApi({ ...PLAYER, reputation: { trustScore: 91.6 } }).trustScore).toBe(92);
  });

  it("leaves out what the API didn't send", () => {
    expect(profileFromApi({ id: A })).toMatchObject({ trustScore: null, cs2Hours: null, inventoryUsd: null, bansCount: 0, flagsCount: 0 });
  });
});

describe("fetchCsrepApi", () => {
  it("asks for all players in one request, with the key in X-API-Key", async () => {
    const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(`https://csrep.gg/api/players?ids=${encodeURIComponent(`${A},${B}`)}`);
      const h = new Headers(init?.headers);
      expect(h.get("X-API-Key")).toBe("secret");
      expect(h.get("Accept")).toBe("application/json");
      return json({ status: "OK", result: [PLAYER, { id: B, cs2_hours: 10 }] });
    });
    const map = await fetchCsrepApi([A, B, A, "not-an-id"], "secret", f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    expect(map.get(A)?.trustScore).toBe(87);
    expect(map.get(B)?.cs2Hours).toBe(10);
  });

  it("is invalid-key when the API refuses the key", async () => {
    const f = async () => json({ status: "ERROR", message: "unauthorized" }, 401);
    await expect(fetchCsrepApi([A], "bad", f as unknown as typeof fetch)).rejects.toMatchObject({ kind: "invalid-key" });
  });

  it("is cloudflare-blocked when Cloudflare's challenge answers instead of the API", async () => {
    const f = async () => new Response("<html><title>Just a moment...</title></html>", { status: 403, headers: { "content-type": "text/html", "cf-mitigated": "challenge" } });
    await expect(fetchCsrepApi([A], "k", f as unknown as typeof fetch)).rejects.toMatchObject({ kind: "cloudflare-blocked" });
  });

  it("is rate-limit on 429, and network when the request fails", async () => {
    await expect(fetchCsrepApi([A], "k", (async () => json({}, 429)) as unknown as typeof fetch)).rejects.toMatchObject({ kind: "rate-limit" });
    await expect(fetchCsrepApi([A], "k", (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch)).rejects.toMatchObject({ kind: "network" });
  });

  it("doesn't ask without valid ids", async () => {
    const f = vi.fn();
    expect((await fetchCsrepApi(["x"], "k", f as unknown as typeof fetch)).size).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("CsrepScraper with an API key", () => {
  it("asks the API once for the lobby instead of opening pages", async () => {
    const { CsrepScraper } = await import("../src/main/csrep");
    const f = vi.fn(async () => json({ status: "OK", result: [PLAYER] }));
    const scraper = new CsrepScraper(null, f as unknown as typeof fetch, undefined, { direct: true, apiKey: "secret" });
    expect(scraper.enabled).toBe(true);
    const map = await scraper.fetchPlayers([A, B], 0);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toContain("/api/players?ids=");
    expect(map.get(A)?.trustScore).toBe(87);
  });

  it("is enabled by the key alone", async () => {
    const { CsrepScraper } = await import("../src/main/csrep");
    expect(new CsrepScraper(null, globalThis.fetch, undefined, { apiKey: "k" }).enabled).toBe(true);
    expect(new CsrepScraper(null, globalThis.fetch).enabled).toBe(false);
  });
});

describe("Controller and the CSRep API key", () => {
  async function setup(initial: Record<string, unknown> = {}, fetchFn?: typeof fetch) {
    const { EventEmitter } = await import("node:events");
    const { Controller } = await import("../src/main/controller");
    const source = new EventEmitter() as import("../src/main/game/source").GameSource;
    source.kind = "steam";
    source.start = () => {};
    source.stop = () => {};
    let saved = initial;
    const c = new Controller({
      version: "test", source,
      store: { load: () => saved, save: (s) => { saved = s as Record<string, unknown>; } },
      overlay: { hotkey: "F8", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
      csrepFetchImpl: fetchFn ?? ((async () => json({ status: "OK", result: [] })) as unknown as typeof fetch),
    });
    return { c, saved: () => saved };
  }

  it("saves a key, uses it, and can remove it again", async () => {
    const { c, saved } = await setup();
    expect(c.state.csrep.hasApiKey).toBe(false);
    expect(c.setCsrepApiKey("  my-key  ")).toBe(true);
    expect(c.state.csrep.hasApiKey).toBe(true);
    expect(c.csrep.apiKey).toBe("my-key");
    expect(saved().csrepApiKey).toBe("my-key");
    c.clearCsrepApiKey();
    expect(c.state.csrep.hasApiKey).toBe(false);
    expect(c.csrep.apiKey).toBeNull();
  });

  it("refuses an empty key", async () => {
    const { c } = await setup();
    expect(c.setCsrepApiKey("   ")).toBe(false);
    expect(c.state.notice).toMatch(/ключ/i);
  });

  it("starts with a saved key", async () => {
    const { c } = await setup({ csrepApiKey: "saved-key" });
    expect(c.state.csrep.hasApiKey).toBe(true);
    expect(c.csrep.apiKey).toBe("saved-key");
  });
});

describe("settingsFileStore and the CSRep API key", () => {
  it("keeps the key encrypted when there is a keychain", async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { settingsFileStore } = await import("../src/main/settings-file");
    const dir = mkdtempSync(join(tmpdir(), "sc-key-"));
    try {
      const file = join(dir, "settings.json");
      const keychain = { isAvailable: () => true, encrypt: (p: string) => Buffer.from(`enc:${p}`).toString("base64"), decrypt: (b: string) => Buffer.from(b, "base64").toString().slice(4) };
      const store = settingsFileStore(file, keychain);
      store.save({ csrepApiKey: "top-secret" });
      expect(readFileSync(file, "utf8")).not.toContain("top-secret");
      expect(store.load().csrepApiKey).toBe("top-secret");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("profileFromApi trust scale", () => {
  it("reads 1 as 1%, not as a fraction meaning 100%", () => {
    expect(profileFromApi({ ...PLAYER, reputation: { trust_score: 1 } }).trustScore).toBe(1);
    expect(profileFromApi({ ...PLAYER, reputation: { trust_score: 0 } }).trustScore).toBe(0);
    expect(profileFromApi({ ...PLAYER, reputation: { trust_score: 0.5 } }).trustScore).toBe(50);
  });
});

describe("switching CSRep off", () => {
  it("turns off every way to CSRep, FlareSolverr included", async () => {
    const { CsrepScraper } = await import("../src/main/csrep");
    const f = vi.fn(async () => json({ status: "OK", result: [PLAYER] }));
    const scraper = new CsrepScraper("http://localhost:8191", f as unknown as typeof fetch, undefined, { direct: true, apiKey: "k" });
    scraper.off = true;
    expect(scraper.enabled).toBe(false);
    expect((await scraper.fetchPlayers([A], 0)).size).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });

  it("shows as off in the app even with a proxy saved", async () => {
    const { EventEmitter } = await import("node:events");
    const { Controller } = await import("../src/main/controller");
    const source = new EventEmitter() as import("../src/main/game/source").GameSource;
    source.kind = "steam";
    source.start = () => {};
    source.stop = () => {};
    let saved: Record<string, unknown> = { flaresolverrUrl: "http://localhost:8191/v1" };
    const c = new Controller({
      version: "test", source,
      store: { load: () => saved, save: (s) => { saved = s as Record<string, unknown>; } },
      overlay: { hotkey: "F8", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
    });
    expect(c.state.csrep.enabled).toBe(true);
    c.setCsrepEnabled(false);
    expect(c.state.csrep.enabled).toBe(false);
    expect(c.csrep.enabled).toBe(false);
  });
});
