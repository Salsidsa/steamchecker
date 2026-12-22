import { describe, expect, it } from "vitest";
import { LeetifyClient, LeetifyError, lookupLobby, type LeetifyProfile } from "../src/main/leetify";
import type { LobbyAnswer } from "../src/main/lobby";
import { missed, NOTHING, type Missed, type PlayerAnswer } from "../src/main/player-source";
import { AVERAGE, HIGH } from "./profiles";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

/** A fake Leetify: `answers[steamId]` is a profile or a ready Response. */
function fake(answers: Record<string, unknown>, o: { key?: string; delayMs?: number } = {}) {
  const log = { urls: [] as string[], headers: [] as Headers[], inFlight: 0, maxInFlight: 0 };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    log.urls.push(url);
    const h = new Headers(init?.headers);
    log.headers.push(h);
    log.maxInFlight = Math.max(log.maxInFlight, ++log.inFlight);
    try {
      if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
      const u = new URL(url);
      const sent = h.get("_leetify_key") ?? h.get("Authorization")?.replace("Bearer ", "");
      if (o.key && sent !== o.key) return json(401, { error: "unauthorized" });
      if (u.pathname === "/api-key/validate") return json(200, {});
      const a = answers[u.searchParams.get("steam64_id") ?? ""];
      if (a instanceof Response) return a.clone();
      return a ? json(200, a) : json(404, { error: "not found" });
    } finally {
      log.inFlight--;
    }
  }) as typeof fetch;
  return { fetchImpl, log };
}

const ID = (n: number) => String(76561198000000000n + BigInt(n));

/** A stand-in for the csst.at fallback: `found` are the profiles it knows, `failed` the players it missed; `before` holds it back. */
function csstAt(found: Record<string, LeetifyProfile>, failed: Record<string, Missed> = {}, before?: Promise<void>) {
  const calls: string[][] = [];
  const fallback = async (ids: string[]): Promise<Map<string, PlayerAnswer<LeetifyProfile>>> => {
    calls.push(ids);
    await before;
    return new Map(ids.map((id) => [id, failed[id] ?? (found[id] ? { kind: "data", data: found[id] } : NOTHING)]));
  };
  return { fallback, calls };
}

describe("LeetifyClient", () => {
  it("asks for /v3/profile with the SteamID64 and sends the key both ways", async () => {
    const f = fake({ [ID(1)]: AVERAGE() }, { key: "secret" });
    const p = await new LeetifyClient("secret", f.fetchImpl).profile(ID(1));
    expect(p.name).toBe("player");
    expect(f.log.urls[0]).toBe(`https://api-public.cs-prod.leetify.com/v3/profile?steam64_id=${ID(1)}`);
    expect(f.log.headers[0].get("Authorization")).toBe("Bearer secret");
    expect(f.log.headers[0].get("_leetify_key")).toBe("secret");
  });

  it("sends no key header without a key", async () => {
    const f = fake({ [ID(1)]: AVERAGE() });
    await new LeetifyClient(null, f.fetchImpl).profile(ID(1));
    expect(f.log.headers[0].has("Authorization")).toBe(false);
    expect(f.log.headers[0].has("_leetify_key")).toBe(false);
  });

  it("names the kind of failure", async () => {
    const kind = async (res: Response | Error) => {
      const fetchImpl = (async () => { if (res instanceof Error) throw res; return res; }) as typeof fetch;
      return new LeetifyClient("k", fetchImpl).profile(ID(1)).then(() => "ok", (e: LeetifyError) => `${e.kind}:${e.retryAfterMs}`);
    };
    expect(await kind(json(401, {}))).toBe("invalid-key:null");
    expect(await kind(json(404, {}))).toBe("not-found:null");
    expect(await kind(json(403, {}))).toBe("not-found:null");
    expect(await kind(json(429, {}, { "Retry-After": "7" }))).toBe("rate-limited:7000");
    expect(await kind(json(429, {}))).toBe("rate-limited:null");
    expect(await kind(json(500, {}))).toBe("server:null");
    expect(await kind(new Response("<html>", { status: 200 }))).toBe("bad-response:null");
    expect(await kind(new TypeError("fetch failed"))).toBe("network:null");
    expect(await kind(Object.assign(new Error("t"), { name: "TimeoutError" }))).toBe("timeout:null");
  });

  it("validates a key", async () => {
    const f = fake({}, { key: "good" });
    expect(await new LeetifyClient("good", f.fetchImpl).validateKey()).toBe(true);
    expect(await new LeetifyClient("bad", f.fetchImpl).validateKey()).toBe(false);
  });
});

describe("lookupLobby", () => {
  it("classifies every player and keeps their order", async () => {
    const f = fake({ [ID(1)]: HIGH(), [ID(2)]: AVERAGE() });
    const out = await lookupLobby(new LeetifyClient("k", f.fetchImpl), [ID(2), ID(1)]);
    expect(out.map((a) => [a.steamId, a.classification])).toEqual([[ID(2), "NORMAL"], [ID(1), "HIGH"]]);
    expect(out[1].detail?.outlier).toBeGreaterThan(60);
    expect(out[1].totalMatches).toBe(30);
  });

  it("treats a player without a public profile as an answer, not a failure", async () => {
    const out = await lookupLobby(new LeetifyClient("k", fake({}).fetchImpl), [ID(1)], { fallback: csstAt({}).fallback });
    expect(out[0]).toMatchObject({ classification: "INSUFFICIENT_DATA", note: "Нет на Leetify или профиль скрыт" });
    expect(out[0].transient).toBeUndefined();
  });

  it("marks rate limits and network problems as temporary, with Retry-After", async () => {
    const f = fake({ [ID(1)]: json(429, {}, { "Retry-After": "12" }), [ID(2)]: HIGH() });
    const out = await lookupLobby(new LeetifyClient("k", f.fetchImpl), [ID(1), ID(2)]);
    expect(out[0]).toMatchObject({ classification: null, transient: true, retryAfterMs: 12_000 });
    expect(out[1].classification).toBe("HIGH");
  });

  it("leaves Leetify out once it refuses the key, lets csst.at answer for everybody, and says why", async () => {
    const f = fake({ [ID(1)]: HIGH() }, { key: "good" });
    const ids = [1, 2, 3, 4, 5, 6].map(ID);
    const sc = csstAt({ [ID(3)]: HIGH() as LeetifyProfile });
    const said: string[] = [];
    const out = await lookupLobby(new LeetifyClient("bad", f.fetchImpl), ids, { concurrency: 1, fallback: sc.fallback, onKeyRejected: (m) => said.push(m) });
    expect(f.log.urls).toHaveLength(1); // no point asking the other five
    expect(sc.calls).toEqual([ids]);
    expect(out[2].classification).toBe("HIGH");
    expect(said).toEqual([expect.stringMatching(/не принял ключ API/)]);
  });

  describe("without a key, when Leetify wants one", () => {
    it("sends every player to csst.at instead of stopping the lobby, and says so once", async () => {
      const sc = csstAt({ [ID(2)]: HIGH() as LeetifyProfile });
      const f = fake({ [ID(1)]: HIGH() }, { key: "required" });
      const needed: number[] = [];
      const out = await lookupLobby(new LeetifyClient(null, f.fetchImpl), [ID(1), ID(2)], {
        concurrency: 1, fallback: sc.fallback, onKeyRequired: () => needed.push(1),
      });
      expect(needed.length).toBeGreaterThan(0);
      expect(sc.calls).toEqual([[ID(1), ID(2)]]);
      expect(out[1].classification).not.toBeNull(); // csst.at's numbers
      expect(out[0].transient).toBeFalsy();
    });

    it("doesn't ask Leetify at all when told to skip it", async () => {
      const sc = csstAt({});
      const f = fake({ [ID(1)]: HIGH() });
      await lookupLobby(new LeetifyClient(null, f.fetchImpl), [ID(1), ID(2)], { fallback: sc.fallback, skipLeetify: true });
      expect(f.log.urls).toHaveLength(0);
      expect(sc.calls).toEqual([[ID(1), ID(2)]]);
    });
  });

  describe("a 403", () => {
    const forbid = (...ns: number[]) => Object.fromEntries(ns.map((n) => [ID(n), json(403, { error: "forbidden" })]));

    it("is a missing profile for one player among others that Leetify answers", async () => {
      const sc = csstAt({});
      const out = await lookupLobby(new LeetifyClient("k", fake({ ...forbid(2), [ID(1)]: HIGH(), [ID(3)]: AVERAGE() }).fetchImpl), [ID(1), ID(2), ID(3)], { fallback: sc.fallback });
      expect(out.map((a) => a.classification)).toEqual(["HIGH", "INSUFFICIENT_DATA", "NORMAL"]);
      expect(sc.calls).toEqual([[ID(2)]]); // and csst.at is asked about that one
    });

    it("is a refused key when it is the answer for every player of a lobby before the key ever worked; csst.at answers for them", async () => {
      const sc = csstAt({ [ID(4)]: HIGH() as LeetifyProfile });
      const ids = [1, 2, 3, 4, 5].map(ID);
      const said: string[] = [];
      const out = await lookupLobby(new LeetifyClient("k", fake(forbid(1, 2, 3, 4, 5)).fetchImpl), ids, { fallback: sc.fallback, onKeyRejected: (m) => said.push(m) });
      expect(said).toEqual([expect.stringMatching(/отклонил все запросы \(HTTP 403\)/)]);
      expect(sc.calls.flat().sort()).toEqual(ids);
      expect(out[3].classification).toBe("HIGH");
    });

    it("is private profiles, not a refused key, once the key has worked", async () => {
      const client = new LeetifyClient("k", fake({ ...forbid(2, 3, 4), [ID(1)]: HIGH() }).fetchImpl);
      await lookupLobby(client, [ID(1)]);
      const said: string[] = [];
      const out = await lookupLobby(client, [2, 3, 4].map(ID), { fallback: csstAt({}).fallback, onKeyRejected: (m) => said.push(m) });
      expect(said).toEqual([]);
      expect(out.map((a) => a.classification)).toEqual(["INSUFFICIENT_DATA", "INSUFFICIENT_DATA", "INSUFFICIENT_DATA"]);
    });

    it("is still a missing profile when the lobby is too small to say (one or two players)", async () => {
      const out = await lookupLobby(new LeetifyClient("k", fake(forbid(1, 2)).fetchImpl), [ID(1), ID(2)], { fallback: csstAt({}).fallback });
      expect(out.map((a) => a.classification)).toEqual(["INSUFFICIENT_DATA", "INSUFFICIENT_DATA"]);
    });

    it("is still a missing profile when some of the others are plain 404s", async () => {
      const out = await lookupLobby(new LeetifyClient("k", fake(forbid(1, 2)).fetchImpl), [ID(1), ID(2), ID(3)], { fallback: csstAt({}).fallback });
      expect(out.map((a) => a.classification)).toEqual(["INSUFFICIENT_DATA", "INSUFFICIENT_DATA", "INSUFFICIENT_DATA"]);
    });
  });

  it("limits the requests in flight", async () => {
    const answers = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [ID(n), AVERAGE()]));
    const f = fake(answers, { delayMs: 5 });
    const out = await lookupLobby(new LeetifyClient("k", f.fetchImpl), Object.keys(answers), { concurrency: 3 });
    expect(out).toHaveLength(8);
    expect(f.log.maxInFlight).toBe(3);
  });

  describe("the csst.at fallback", () => {
    it("is asked only about players Leetify doesn't know, and its profile becomes the answer", async () => {
      const sc = csstAt({ [ID(2)]: AVERAGE() });
      const out = await lookupLobby(new LeetifyClient("k", fake({ [ID(1)]: HIGH() }).fetchImpl), [ID(1), ID(2)], {
        fallback: sc.fallback,
      });
      expect(sc.calls).toEqual([[ID(2)]]);
      expect(out[0].classification).toBe("HIGH");
      expect(out[1]).toMatchObject({ classification: "NORMAL", note: expect.stringMatching(/csst\.at/) });
    });

    it("is not asked at all when Leetify knows everybody", async () => {
      const sc = csstAt({});
      await lookupLobby(new LeetifyClient("k", fake({ [ID(1)]: HIGH() }).fetchImpl), [ID(1)], { fallback: sc.fallback });
      expect(sc.calls).toEqual([]);
    });

    describe("while it is still running", () => {
      /** A fallback that answers only when the test lets it. */
      function slow(found: Record<string, LeetifyProfile>) {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        return { ...csstAt(found, {}, gate), release };
      }
      const tick = () => new Promise((r) => setTimeout(r, 20));

      it("hands over the players Leetify answered for, without waiting for it", async () => {
        const sc = slow({ [ID(2)]: AVERAGE() });
        const early: LobbyAnswer[][] = [];
        let finished = false;
        const done = lookupLobby(new LeetifyClient("k", fake({ [ID(1)]: HIGH() }).fetchImpl), [ID(1), ID(2)], {
          fallback: sc.fallback,
          onEarly: (a) => early.push(a),
        }).then((out) => ((finished = true), out));
        await tick();
        expect(sc.calls).toHaveLength(1); // the fallback is out...
        expect(finished).toBe(false);
        expect(early).toHaveLength(1); // ...and Leetify's answer is already out too
        expect(early[0].map((a) => [a.steamId, a.classification])).toEqual([[ID(1), "HIGH"]]);

        sc.release();
        const out = await done;
        expect(out.map((a) => [a.steamId, a.classification])).toEqual([[ID(1), "HIGH"], [ID(2), "NORMAL"]]); // the final list has everybody
        expect(early).toHaveLength(1);
      });

      it("includes a temporary failure among the early answers, so the caller can tell it from 'still out'", async () => {
        const sc = slow({});
        const early: LobbyAnswer[][] = [];
        const f = fake({ [ID(1)]: json(429, {}, { "Retry-After": "12" }) });
        const done = lookupLobby(new LeetifyClient("k", f.fetchImpl), [ID(1), ID(2)], { fallback: sc.fallback, onEarly: (a) => early.push(a) });
        await tick();
        expect(early[0]).toHaveLength(1);
        expect(early[0][0]).toMatchObject({ steamId: ID(1), transient: true, retryAfterMs: 12_000 });
        sc.release();
        await done;
      });

      it("says nothing early when Leetify knows everybody, or when nobody was settled", async () => {
        const early: LobbyAnswer[][] = [];
        await lookupLobby(new LeetifyClient("k", fake({ [ID(1)]: HIGH() }).fetchImpl), [ID(1)], { fallback: csstAt({}).fallback, onEarly: (a) => early.push(a) });
        await lookupLobby(new LeetifyClient("k", fake({}).fetchImpl), [ID(1), ID(2)], { fallback: csstAt({}).fallback, onEarly: (a) => early.push(a) });
        expect(early).toEqual([]);
      });

      it("is not failed by a listener that throws", async () => {
        const out = await lookupLobby(new LeetifyClient("k", fake({ [ID(1)]: HIGH() }).fetchImpl), [ID(1), ID(2)], {
          fallback: csstAt({ [ID(2)]: AVERAGE() }).fallback,
          onEarly: () => { throw new Error("listener bug"); },
        });
        expect(out.map((a) => a.classification)).toEqual(["HIGH", "NORMAL"]);
      });
    });

    it("says why when its answer can't be read, instead of guessing the profile is private, and looks again in five minutes", async () => {
      const sc = csstAt({}, { [ID(1)]: missed("broken", "Unexpected token < in JSON") });
      const out = await lookupLobby(new LeetifyClient("k", fake({}).fetchImpl), [ID(1)], { fallback: sc.fallback });
      expect(out[0]).toMatchObject({ classification: "INSUFFICIENT_DATA", recheckAfterMs: 5 * 60_000 });
      expect(out[0].note).toBe("Нет на Leetify или профиль скрыт. csst.at проверить не смог: Unexpected token < in JSON");
      expect(out[0].transient).toBeUndefined(); // a transient answer would hold the rest of the lobby back
    });

    it.each(["unavailable", "check"] as const)("asks again later when the problem can clear up by itself (%s)", async (reason) => {
      const sc = csstAt({}, { [ID(1)]: missed(reason, "try later") });
      const out = await lookupLobby(new LeetifyClient("k", fake({}).fetchImpl), [ID(1)], { fallback: sc.fallback });
      expect(out[0]).toMatchObject({ classification: null, transient: true, retryAfterMs: 60_000 });
      expect(out[0].note).toBe("Нет на Leetify, и csst.at не ответил: try later");
    });

    it("keeps the plain answer when the fallback works and csst.at has nothing on the player", async () => {
      const out = await lookupLobby(new LeetifyClient("k", fake({}).fetchImpl), [ID(1)], { fallback: csstAt({}).fallback });
      expect(out[0].note).toBe("Нет на Leetify или профиль скрыт");
      expect(out[0].recheckAfterMs).toBeUndefined(); // a real "nothing there" keeps the usual cache time
    });

    it("asks again soon about a player csst.at failed for, not about the ones it has nothing on", async () => {
      const sc = csstAt({ [ID(2)]: AVERAGE() }, { [ID(3)]: missed("unavailable", "HTTP 503") });
      const out = await lookupLobby(new LeetifyClient("k", fake({}).fetchImpl), [ID(1), ID(2), ID(3)], { fallback: sc.fallback });
      expect(out[0]).toMatchObject({ classification: "INSUFFICIENT_DATA", note: "Нет на Leetify или профиль скрыт" });
      expect(out[1].classification).toBe("NORMAL");
      expect(out[2]).toMatchObject({ classification: null, transient: true, retryAfterMs: 60_000 });
      expect(out[2].note).toBe("Нет на Leetify, и csst.at не ответил: HTTP 503");
    });
  });

  describe("one player's data can't break the others", () => {
    const unreadable = { ...AVERAGE(), bans: "none" } as unknown as LeetifyProfile; // bans has to be a list

    it("gives a profile the analysis can't read its own answer, and the others keep theirs", async () => {
      const f = fake({ [ID(1)]: HIGH(), [ID(2)]: unreadable, [ID(3)]: AVERAGE() });
      const out = await lookupLobby(new LeetifyClient("k", f.fetchImpl), [ID(1), ID(2), ID(3)]);
      expect(out.map((a) => [a.steamId, a.classification])).toEqual([[ID(1), "HIGH"], [ID(2), "INSUFFICIENT_DATA"], [ID(3), "NORMAL"]]);
      expect(out[1].note).toBe("Leetify прислал профиль, который приложение не смогло прочитать");
      expect(out[1].transient).toBeUndefined(); // settled: the same data would fail the same way in 15 s
    });

    it("does the same for a profile from csst.at", async () => {
      const sc = csstAt({ [ID(2)]: unreadable, [ID(3)]: HIGH() });
      const out = await lookupLobby(new LeetifyClient("k", fake({ [ID(1)]: AVERAGE() }).fetchImpl), [ID(1), ID(2), ID(3)], { fallback: sc.fallback });
      expect(out.map((a) => a.classification)).toEqual(["NORMAL", "INSUFFICIENT_DATA", "HIGH"]);
      expect(out[1].note).toBe("csst.at прислал профиль, который приложение не смогло прочитать");
      expect(out[1].transient).toBeUndefined();
    });

    it("makes an unexpected error while fetching one profile that player's temporary failure", async () => {
      const client = new LeetifyClient("k", fake({ [ID(1)]: HIGH(), [ID(2)]: AVERAGE() }).fetchImpl);
      const real = client.profile.bind(client);
      client.profile = async (id: string) => { if (id === ID(2)) throw new TypeError("boom"); return real(id); };
      const out = await lookupLobby(client, [ID(1), ID(2)]);
      expect(out[0].classification).toBe("HIGH");
      expect(out[1]).toMatchObject({ classification: null, transient: true });
      expect(out[1].note).toContain("boom");
    });
  });

  it("reports whether Leetify could be reached", async () => {
    const seen: boolean[] = [];
    const down = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
    await lookupLobby(new LeetifyClient("k", down), [ID(1)], { onReach: (ok) => seen.push(ok) });
    await lookupLobby(new LeetifyClient("k", fake({ [ID(1)]: AVERAGE() }).fetchImpl), [ID(1)], { onReach: (ok) => seen.push(ok) });
    expect(seen).toEqual([false, true]);
  });
});
