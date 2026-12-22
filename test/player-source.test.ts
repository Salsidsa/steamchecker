import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askEach, dataOf, missed, NOTHING, WatchedSource, type PlayerAnswer, type PlayerSource, type SourceStatus, SparingSource } from "../src/main/player-source";
import { fakeSource } from "./sources";

const ID = (n: number) => String(76561198000000000n + BigInt(n));
const IDS = [1, 2, 3, 4, 5].map(ID);
const data = (v: string): PlayerAnswer<string> => ({ kind: "data", data: v });
const kinds = (m: ReadonlyMap<string, PlayerAnswer<unknown>>, ids = IDS) => ids.map((id) => m.get(id)?.kind);

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("askEach", () => {
  it("answers for every player, and asks about nobody twice", async () => {
    const ask = vi.fn(async (id: string) => (id === ID(2) ? NOTHING : data(id)));
    const out = await askEach([...IDS, ID(1)], ask, { concurrency: 2 });
    expect(kinds(out)).toEqual(["data", "nothing", "data", "data", "data"]);
    expect(ask).toHaveBeenCalledTimes(5);
  });

  it("never asks about something that isn't a SteamID64", async () => {
    const ask = vi.fn(async (id: string) => data(id));
    const out = await askEach(["../admin", ID(1)], ask, { concurrency: 1 });
    expect(out.get("../admin")).toEqual(NOTHING);
    expect(ask.mock.calls).toEqual([[ID(1)]]);
  });

  it("one player's failure, an exception included, costs only that player", async () => {
    const out = await askEach(IDS, async (id) => {
      if (id === ID(2)) return missed("unavailable", "HTTP 500");
      if (id === ID(3)) throw new Error("parser bug\n  at somewhere");
      return data(id);
    }, { concurrency: 1 });
    expect(kinds(out)).toEqual(["data", "missed", "missed", "data", "data"]);
    expect(out.get(ID(3))).toEqual({ kind: "missed", reason: "broken", detail: "parser bug" });
  });

  it.each(["check", "busy"] as const)("stops at %s, and whoever is left is missed for the same reason", async (reason) => {
    const ask = vi.fn(async (id: string) => (id === ID(2) ? missed(reason, "stop") : data(id)));
    const out = await askEach(IDS, ask, { concurrency: 1 });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(kinds(out)).toEqual(["data", "missed", "missed", "missed", "missed"]);
    expect(out.get(ID(5))).toMatchObject({ reason });
  });

  it("with firstAlone, asks nobody else when the first one fails", async () => {
    const ask = vi.fn(async () => missed("unavailable", "HTTP 503"));
    const out = await askEach(IDS, ask, { concurrency: 2, firstAlone: true });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(kinds(out)).toEqual(["missed", "missed", "missed", "missed", "missed"]);
  });

  it("keeps to the concurrency, and pauses between one worker's requests", async () => {
    vi.useFakeTimers();
    try {
      let now = 0, most = 0;
      const ask = async (id: string) => {
        most = Math.max(most, ++now);
        await new Promise((r) => setTimeout(r, 10));
        now--;
        return data(id);
      };
      let done = false;
      const p = askEach(IDS, ask, { concurrency: 2, delayMs: 1000 }).then((r) => ((done = true), r));
      await vi.advanceTimersByTimeAsync(1500);
      expect(done).toBe(false); // the third and fourth are in, the fifth waits for another pause
      await vi.advanceTimersByTimeAsync(2000);
      expect(kinds(await p)).toEqual(["data", "data", "data", "data", "data"]);
      expect(most).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("WatchedSource", () => {
  const watch = (inner: PlayerSource<string>, o: { now?: () => number; keepMs?: number } = {}) => {
    const seen: SourceStatus[] = [];
    return { source: new WatchedSource("site", inner, { onStatus: (s) => seen.push(s), ...o }), seen };
  };

  it("asks again only about the players the site missed", async () => {
    let up = false;
    const inner = fakeSource<string>((id) => (id === ID(1) ? data("one") : id === ID(2) ? NOTHING : up ? data("late") : missed("unavailable", "HTTP 429")));
    const { source } = watch(inner);
    await source.lookup([ID(1), ID(2), ID(3)]);
    up = true;
    const out = await source.lookup([ID(1), ID(2), ID(3)]);
    expect(inner.calls).toEqual([[ID(1), ID(2), ID(3)], [ID(3)]]);
    expect(out.get(ID(1))).toEqual(data("one"));
    expect(out.get(ID(2))).toEqual(NOTHING);
    expect(out.get(ID(3))).toEqual(data("late"));
  });

  it("says when the site had no time for everybody, which is no failure of its", async () => {
    const statuses: SourceStatus[] = [];
    const site = fakeSource<string>((id) => (id === ID(1) ? data("x") : missed("busy", "HTTP 429")));
    const watched = new WatchedSource("site", site, { onStatus: (s) => statuses.push(s) });
    await watched.lookup([ID(1), ID(2)]);
    await watched.lookup([ID(3)]);
    expect(statuses).toEqual([{ state: "ok", detail: null, busy: true }, { state: "ok", detail: null, busy: true }]);
  });

  it("doesn't remember an unfinished answer: the next look asks the site again", async () => {
    let unfinished = true;
    const site = fakeSource<number>(() => (unfinished ? { kind: "data", data: 1, unfinished } : { kind: "data", data: 2 }));
    const watched = new WatchedSource("site", site, { onStatus: () => {} });
    const ask = async () => dataOf((await watched.lookup(["76561198000000001"])).get("76561198000000001"));
    expect(await ask()).toBe(1);
    unfinished = false;
    expect([await ask(), await ask()]).toEqual([2, 2]);
    expect(site.calls).toHaveLength(2);
  });

  it("forgets what the site said after a while", async () => {
    let t = 0;
    const inner = fakeSource<string>(() => data("x"));
    const { source } = watch(inner, { now: () => t, keepMs: 1000 });
    await source.lookup([ID(1)]);
    t = 999;
    await source.lookup([ID(1)]);
    expect(inner.calls).toHaveLength(1);
    t = 1000;
    await source.lookup([ID(1)]);
    expect(inner.calls).toHaveLength(2);
  });

  it("says how the site fared, and nothing when it wasn't asked", async () => {
    const answers: Record<string, PlayerAnswer<string>> = {
      [ID(1)]: data("x"), [ID(2)]: missed("unavailable", "HTTP 500"), [ID(3)]: missed("check", "Cloudflare"),
    };
    const { source, seen } = watch(fakeSource<string>((id) => answers[id]));
    await source.lookup([ID(2)]);
    await source.lookup([ID(1), ID(2)]); // it answered for somebody: the site is fine
    await source.lookup([ID(1)]); // remembered
    await source.lookup([ID(1), ID(3)]);
    expect(seen).toEqual([
      { state: "unavailable", detail: "HTTP 500" },
      { state: "ok", detail: null },
      { state: "check", detail: "Cloudflare" },
    ]);
  });

  it("holds an adapter to its promise: one that throws, or leaves a player out, has missed them", async () => {
    const throwing = watch({ enabled: true, lookup: async () => { throw new Error("boom"); } });
    expect((await throwing.source.lookup([ID(1)])).get(ID(1))).toEqual({ kind: "missed", reason: "broken", detail: "boom" });
    expect(throwing.seen).toEqual([{ state: "unavailable", detail: "boom" }]);
    const forgetful = watch({ enabled: true, lookup: async () => new Map() });
    expect((await forgetful.source.lookup([ID(1)])).get(ID(1))).toMatchObject({ kind: "missed", reason: "broken" });
  });
});

describe("SparingSource", () => {
  it("asks about a few players at a time, and says the site is busy for the rest", async () => {
    let now = 0;
    const asked: string[][] = [], source = { enabled: true, lookup: async (ids: string[]) => { asked.push(ids); return new Map(ids.map((id) => [id, NOTHING])); } };
    const s = new SparingSource(source, 2, 1000, () => now);
    expect([...(await s.lookup(["a", "b", "c"])).values()].map((x) => x.kind)).toEqual(["nothing", "nothing", "missed"]);
    await s.lookup(["c"]);
    now = 1000;
    await s.lookup(["c"]);
    expect(asked).toEqual([["a", "b"], ["c"]]);
  });
});
