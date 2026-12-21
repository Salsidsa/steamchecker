import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bridge } from "../src/shared/types";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.resetModules(); });

describe("the Steam-overlay page's bridge", () => {
  it("loads the page anew once the app behind it is another version, whose page looks different", async () => {
    vi.useFakeTimers();
    let version = "1.0.0", up = true;
    const reload = vi.fn(), window: { cs2clean?: Bridge } = {};
    vi.stubGlobal("window", window);
    vi.stubGlobal("location", { reload });
    vi.stubGlobal("fetch", async () => { if (!up) throw new Error("closed"); return { ok: true, json: async () => ({ version }) }; });
    await import("../src/renderer/web-bridge");
    await window.cs2clean!.getState();
    const off = window.cs2clean!.onState(() => {});
    await vi.advanceTimersByTimeAsync(3000);
    up = false; // the update is being installed
    await vi.advanceTimersByTimeAsync(3000);
    up = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(reload).not.toHaveBeenCalled(); // the same version started again
    version = "1.0.1";
    await vi.advanceTimersByTimeAsync(1000);
    expect(reload).toHaveBeenCalled();
    off();
  });
});
