import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bridge } from "../src/shared/types";

afterEach(() => vi.unstubAllGlobals());

describe("choosing the bridge", () => {
  it("takes a bridge registered after the module loaded (the Steam-overlay page registers its own late)", async () => {
    vi.resetModules();
    const win: { cs2clean?: Partial<Bridge> } = {};
    vi.stubGlobal("window", win);
    vi.stubGlobal("location", { search: "" });
    const { bridge } = await import("../src/renderer/bridge");
    const late = { getState: vi.fn(async () => ({ version: "late" })) };
    win.cs2clean = late as unknown as Bridge;
    expect((await bridge.getState()).version).toBe("late");
  });
});
