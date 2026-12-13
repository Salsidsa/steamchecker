import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { Controller, type Settings } from "../src/main/controller";
import type { GameSource } from "../src/main/game/source";
import { overlayShown, shownView } from "../src/shared/overlay-keys";
import type { AppState } from "../src/shared/types";

function controller(initial: Settings = {}) {
  const source = new EventEmitter() as GameSource;
  source.kind = "steam";
  source.start = () => {};
  source.stop = () => {};
  source.refresh = () => {};
  let saved: Settings = initial;
  const c = new Controller({
    version: "test",
    source,
    store: { load: () => saved, save: (s) => { saved = s; } },
    overlay: { hotkey: "F8", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "window", visible: false, view: "lobby", focusSlot: null, siren: false },
  });
  return { c, saved: () => saved };
}

type Overlay = AppState["overlay"];
const base = { visible: false, view: "lobby", tabHeld: false, showOnTab: true } as Overlay;

describe("overlayShown / shownView", () => {
  it("shows the overlay while TAB is held, with the lobby list", () => {
    const o = { ...base, tabHeld: true, view: "player" } as Overlay;
    expect(overlayShown(o)).toBe(true);
    expect(shownView(o)).toBe("lobby");
  });

  it("keeps a pinned view as it is, TAB or not", () => {
    const o = { ...base, visible: true, view: "detail", tabHeld: true } as Overlay;
    expect(overlayShown(o)).toBe(true);
    expect(shownView(o)).toBe("detail");
  });

  it("ignores TAB when showing on TAB is off", () => {
    expect(overlayShown({ ...base, tabHeld: true, showOnTab: false } as Overlay)).toBe(false);
  });

  it("is hidden when neither pinned nor TAB", () => {
    expect(overlayShown(base)).toBe(false);
  });
});

describe("Controller and TAB", () => {
  it("starts with showing on TAB on, on the right", () => {
    const { c } = controller();
    expect(c.state.overlay.showOnTab).toBe(true);
    expect(c.state.overlay.side).toBe("right");
    expect(c.state.overlay.tabHeld).toBe(false);
  });

  it("follows TAB without touching the pinned state", () => {
    const { c } = controller();
    c.setTabHeld(true);
    expect(c.state.overlay.tabHeld).toBe(true);
    expect(c.state.overlay.visible).toBe(false);
    c.setTabHeld(false);
    expect(c.state.overlay.tabHeld).toBe(false);
  });

  it("saves the TAB setting and the side", () => {
    const { c, saved } = controller();
    c.setShowOnTab(false);
    c.setOverlaySide("left");
    expect(c.state.overlay.showOnTab).toBe(false);
    expect(c.state.overlay.side).toBe("left");
    expect(saved()).toMatchObject({ showOnTab: false, overlaySide: "left" });
  });

  it("drops a hold in progress when showing on TAB is switched off", () => {
    const { c } = controller();
    c.setTabHeld(true);
    c.setShowOnTab(false);
    expect(c.state.overlay.tabHeld).toBe(false);
  });

  it("reads the saved settings back", () => {
    const { c } = controller({ showOnTab: false, overlaySide: "left" });
    expect(c.state.overlay.showOnTab).toBe(false);
    expect(c.state.overlay.side).toBe("left");
  });
});

describe("Controller and CSRep on/off", () => {
  function withCsrep(initial: Settings = {}) {
    const source = new EventEmitter() as GameSource;
    source.kind = "steam";
    source.start = () => {};
    source.stop = () => {};
    let saved: Settings = initial;
    const c = new Controller({
      version: "test", source,
      store: { load: () => saved, save: (s) => { saved = s; } },
      overlay: { hotkey: "F8", detailHotkey: "F7", cycleHotkey: "F6", previousHotkey: "Shift+F6", mode: "none", visible: false, view: "lobby", focusSlot: null, siren: false },
      csrepFetchImpl: (async () => new Response("")) as unknown as typeof fetch,
    });
    return { c, saved: () => saved };
  }

  it("reads csrep.gg by default when the app gives it a fetch", () => {
    const { c } = withCsrep();
    expect(c.state.csrep.enabled).toBe(true);
    expect(c.csrep.enabled).toBe(true);
  });

  it("can be switched off and on, and remembers it", () => {
    const { c, saved } = withCsrep();
    c.setCsrepEnabled(false);
    expect(c.state.csrep.enabled).toBe(false);
    expect(c.csrep.enabled).toBe(false);
    expect(saved().csrepEnabled).toBe(false);
    c.setCsrepEnabled(true);
    expect(c.csrep.enabled).toBe(true);
  });

  it("starts switched off when it was saved so", () => {
    const { c } = withCsrep({ csrepEnabled: false });
    expect(c.state.csrep.enabled).toBe(false);
  });
});

describe("Controller and the Steam-overlay page", () => {
  it("has no address until the local server has one, then shows it", () => {
    const { c } = controller();
    expect(c.state.webOverlayUrl).toBeNull();
    c.setWebOverlayUrl("http://127.0.0.1:37216/abc/");
    expect(c.state.webOverlayUrl).toBe("http://127.0.0.1:37216/abc/");
  });
});
