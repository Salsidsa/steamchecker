import { describe, expect, it } from "vitest";
import { isCs2Window, TabHoldTracker } from "../src/main/tab-hold";

describe("TabHoldTracker", () => {
  it("reports a hold while TAB is down in CS2, and the release", () => {
    const t = new TabHoldTracker();
    expect(t.update(false, true)).toBeNull();
    expect(t.update(true, true)).toBe("held");
    expect(t.update(true, true)).toBeNull(); // still held: nothing new
    expect(t.update(false, true)).toBe("released");
    expect(t.update(false, true)).toBeNull();
  });

  it("ignores TAB pressed in another program", () => {
    const t = new TabHoldTracker();
    expect(t.update(true, false)).toBeNull();
    expect(t.update(false, false)).toBeNull();
  });

  it("releases when CS2 loses focus while TAB is still down (alt-tab)", () => {
    const t = new TabHoldTracker();
    expect(t.update(true, true)).toBe("held");
    expect(t.update(true, false)).toBe("released");
  });

  it("starts a new hold when focus comes back with TAB down", () => {
    const t = new TabHoldTracker();
    t.update(true, false);
    expect(t.update(true, true)).toBe("held");
  });

  it("can be reset (e.g. when the feature is switched off mid-hold) and reports the release", () => {
    const t = new TabHoldTracker();
    t.update(true, true);
    expect(t.reset()).toBe("released");
    expect(t.reset()).toBeNull();
  });
});

describe("isCs2Window", () => {
  it("recognises CS2's window by its title", () => {
    expect(isCs2Window("Counter-Strike 2", "SDL_app")).toBe(true);
  });

  it("is false for other windows, even ones mentioning CS2", () => {
    expect(isCs2Window("Counter-Strike 2 - YouTube - Google Chrome", "Chrome_WidgetWin_1")).toBe(false);
    expect(isCs2Window("CS2Clean", "Chrome_WidgetWin_1")).toBe(false);
    expect(isCs2Window("", "")).toBe(false);
  });
});

describe("TabWatcher", () => {
  it("reports TAB held in CS2 and released, asking for the window in front only while TAB is down", async () => {
    const { vi } = await import("vitest");
    const { TabWatcher } = await import("../src/main/tab-watch");
    vi.useFakeTimers();
    try {
      let down = false;
      const foreground = vi.fn(() => ({ title: "Counter-Strike 2", className: "SDL_app" }));
      const changes: boolean[] = [];
      const w = new TabWatcher((held) => changes.push(held), () => true, { tabDown: () => down, foreground });
      w.start();
      vi.advanceTimersByTime(200);
      expect(foreground).not.toHaveBeenCalled();
      down = true;
      vi.advanceTimersByTime(50);
      expect(changes).toEqual([true]);
      down = false;
      vi.advanceTimersByTime(50);
      expect(changes).toEqual([true, false]);
      w.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets go of a hold when it stops being active, and when stopped", async () => {
    const { vi } = await import("vitest");
    const { TabWatcher } = await import("../src/main/tab-watch");
    vi.useFakeTimers();
    try {
      let active = true;
      const changes: boolean[] = [];
      const w = new TabWatcher((held) => changes.push(held), () => active, { tabDown: () => true, foreground: () => ({ title: "Counter-Strike 2", className: "SDL_app" }) });
      w.start();
      expect(changes).toEqual([true]);
      active = false;
      vi.advanceTimersByTime(50);
      expect(changes).toEqual([true, false]);
      active = true;
      vi.advanceTimersByTime(1100);
      expect(changes).toEqual([true, false, true]);
      w.stop();
      expect(changes).toEqual([true, false, true, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing without a way to ask Windows (other systems)", async () => {
    const { TabWatcher } = await import("../src/main/tab-watch");
    const w = new TabWatcher(() => { throw new Error("no"); }, () => true, null);
    expect(w.supported).toBe(false);
    w.start();
    w.stop();
  });
});
