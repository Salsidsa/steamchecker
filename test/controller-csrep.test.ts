import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { Controller, type Settings } from "../src/main/controller";
import type { GameSource } from "../src/main/game/source";

function controller(initial: Settings = {}) {
  const source = new EventEmitter() as GameSource;
  source.kind = "steam";
  source.start = () => {};
  source.stop = () => {};
  let saved: Settings = initial;
  const c = new Controller({
    version: "test", source,
    store: { load: () => saved, save: (s) => { saved = s; } },
    csrepFetchImpl: (async () => new Response("")) as unknown as typeof fetch,
  });
  return { c, saved: () => saved };
}

describe("Controller and CSRep on/off", () => {
  it("reads csrep.gg by default when the app gives it a fetch", () => {
    const { c } = controller();
    expect(c.state.csrep.enabled).toBe(true);
    expect(c.csrep.enabled).toBe(true);
  });

  it("can be switched off and on, and remembers it", () => {
    const { c, saved } = controller();
    c.setCsrepEnabled(false);
    expect(c.state.csrep.enabled).toBe(false);
    expect(c.csrep.enabled).toBe(false);
    expect(saved().csrepEnabled).toBe(false);
    c.setCsrepEnabled(true);
    expect(c.csrep.enabled).toBe(true);
  });

  it("starts switched off when it was saved so", () => {
    const { c } = controller({ csrepEnabled: false });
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
