import { describe, expect, it, vi } from "vitest";
import {
  challengePageFor,
  isChallengeDocument,
  isChallengeResponse,
  withChallengeSolver,
} from "../src/main/cloudflare";

const CHALLENGE_HTML = `<!DOCTYPE html><html><head><title>Just a moment...</title></head>
<body><script>window._cf_chl_opt={cvId:'3'};</script><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></body></html>`;

function response(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { "content-type": "text/html", ...headers } });
}

describe("isChallengeResponse", () => {
  it("is a challenge when Cloudflare says so in the cf-mitigated header", () => {
    expect(isChallengeResponse(403, "challenge", "")).toBe(true);
  });

  it("is a challenge when a 403 body carries Cloudflare's challenge script", () => {
    expect(isChallengeResponse(403, null, CHALLENGE_HTML)).toBe(true);
  });

  it("is a challenge when a 503 body is Cloudflare's interstitial", () => {
    expect(isChallengeResponse(503, null, CHALLENGE_HTML)).toBe(true);
  });

  it("is not a challenge for a normal page", () => {
    expect(isChallengeResponse(200, null, "<html><body>Trust Score 99%</body></html>")).toBe(false);
  });

  it("is not a challenge for a plain 404", () => {
    expect(isChallengeResponse(404, null, "<html><body>Player not found</body></html>")).toBe(false);
  });

  it("is not a challenge for a real page that carries Cloudflare's bot-detection script", () => {
    const page = `<html><head><title>s1mple — CS2 Stats | csst.at</title></head><body>Premier 26,235
      <script>var u='/cdn-cgi/challenge-platform/scripts/jsd/main.js?ray=a68f';</script>
      <div class="cf-turnstile" data-sitekey="x"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></body></html>`;
    expect(isChallengeResponse(200, null, page)).toBe(false);
    expect(isChallengeDocument("s1mple — CS2 Stats | csst.at", page)).toBe(false);
  });

  it("is a challenge for a 200 interstitial (managed challenge served with 200)", () => {
    expect(isChallengeResponse(200, null, CHALLENGE_HTML)).toBe(true);
  });
});

describe("isChallengeDocument", () => {
  it("recognises Cloudflare's waiting-room title in English and Russian", () => {
    expect(isChallengeDocument("Just a moment...", "<html></html>")).toBe(true);
    expect(isChallengeDocument("Один момент…", "<html></html>")).toBe(true);
  });

  it("recognises the challenge by its markup when the title is generic", () => {
    expect(isChallengeDocument("csrep.gg", CHALLENGE_HTML)).toBe(true);
  });

  it("is false for the real page", () => {
    expect(isChallengeDocument("Player | CSRep.gg", "<html><body><h1>Trust Score</h1></body></html>")).toBe(false);
  });
});

describe("challengePageFor", () => {
  it("maps csst.at's HTMX fragment to the player's profile page", () => {
    expect(challengePageFor("https://csst.at/76561198000000001/leetify-extra")).toBe("https://csst.at/profile/76561198000000001");
  });

  it("keeps a normal page URL as it is", () => {
    expect(challengePageFor("https://csrep.gg/player/76561198000000001")).toBe("https://csrep.gg/player/76561198000000001");
  });
});

describe("withChallengeSolver", () => {
  it("returns the first answer untouched when there is no challenge", async () => {
    const fetchFn = vi.fn(async () => response("ok"));
    const solve = vi.fn(async () => true);
    const f = withChallengeSolver(fetchFn, solve);
    const res = await f("https://csrep.gg/player/1");
    expect(await res.text()).toBe("ok");
    expect(solve).not.toHaveBeenCalled();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("solves the challenge on the mapped page, then asks again once", async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" }))
      .mockResolvedValueOnce(response("profile"));
    const solve = vi.fn(async () => true);
    const f = withChallengeSolver(fetchFn, solve);
    const res = await f("https://csst.at/76561198000000001/leetify-extra");
    expect(await res.text()).toBe("profile");
    expect(solve).toHaveBeenCalledWith("https://csst.at/profile/76561198000000001");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("gives back the challenged answer when solving failed, without a second request", async () => {
    const fetchFn = vi.fn(async () => response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" }));
    const solve = vi.fn(async () => false);
    const f = withChallengeSolver(fetchFn, solve);
    const res = await f("https://csrep.gg/player/1");
    expect(res.status).toBe(403);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("lets the caller still read the body of the answer it gets back", async () => {
    const fetchFn = vi.fn(async () => response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" }));
    const f = withChallengeSolver(fetchFn, async () => false);
    const res = await f("https://csrep.gg/player/1");
    expect(await res.text()).toContain("_cf_chl_opt");
  });

  it("solves once per site when several requests hit the challenge together", async () => {
    let solved = false;
    const fetchFn = vi.fn(async () => (solved ? response("ok") : response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" })));
    const solve = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      solved = true;
      return true;
    });
    const f = withChallengeSolver(fetchFn, solve);
    const all = await Promise.all([f("https://csrep.gg/player/1"), f("https://csrep.gg/player/2"), f("https://csrep.gg/player/3")]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(solve).toHaveBeenCalledTimes(1);
  });
});

describe("SiteCheckGate", () => {
  it("lets a hidden try happen until a site turned out to want a click, then waits", async () => {
    const { SiteCheckGate } = await import("../src/main/cloudflare");
    let now = 1_000;
    const gate = new SiteCheckGate(10_000, () => now);
    expect(gate.mayTryHidden("csrep.gg")).toBe(true);
    expect(gate.needsClick("csrep.gg")).toBe(true); // first time: report it
    expect(gate.needsClick("csrep.gg")).toBe(false); // already reported
    expect(gate.mayTryHidden("csrep.gg")).toBe(false);
    expect(gate.mayTryHidden("csst.at")).toBe(true);
    now += 10_001;
    expect(gate.mayTryHidden("csrep.gg")).toBe(true);
  });

  it("forgets the wait once the site has been passed", async () => {
    const { SiteCheckGate } = await import("../src/main/cloudflare");
    const gate = new SiteCheckGate(10_000, () => 0);
    gate.needsClick("csrep.gg");
    expect(gate.passed("csrep.gg")).toBe(true); // it was waiting: report the change
    expect(gate.passed("csrep.gg")).toBe(false);
    expect(gate.mayTryHidden("csrep.gg")).toBe(true);
  });
});

describe("withChallengeSolver's onPassed", () => {
  it("is told when an answer turns out to be the real page, and not for a 200 challenge it couldn't solve", async () => {
    const { withChallengeSolver: wrap } = await import("../src/main/cloudflare");
    const passed: string[] = [];
    const ok = wrap(async () => response("page"), async () => true, undefined, { onPassed: (u) => passed.push(u) });
    await ok("https://csst.at/profile/1");
    expect(passed).toEqual(["https://csst.at/profile/1"]);

    const stuck = wrap(async () => response(CHALLENGE_HTML, 200), async () => false, undefined, { onPassed: (u) => passed.push(u) });
    await stuck("https://csrep.gg/player/1");
    expect(passed).toEqual(["https://csst.at/profile/1"]);
  });

  it("is told after a solved challenge only when the second answer is the page", async () => {
    const { withChallengeSolver: wrap } = await import("../src/main/cloudflare");
    const passed: string[] = [];
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" }))
      .mockResolvedValueOnce(response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" }));
    const f = wrap(fetchFn, async () => true, undefined, { onPassed: (u) => passed.push(u) });
    await f("https://csrep.gg/player/1");
    expect(passed).toEqual([]);
  });
});

describe("Slots", () => {
  it("runs at most N tasks at once, in order, and keeps going after a failure", async () => {
    const { Slots } = await import("../src/main/cloudflare");
    const slots = new Slots(2);
    let running = 0;
    let most = 0;
    const order: number[] = [];
    const task = (i: number, fail = false) => slots.run(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      order.push(i);
      if (fail) throw new Error("x");
      return i;
    });
    const results = await Promise.allSettled([task(1), task(2, true), task(3), task(4)]);
    expect(most).toBe(2);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled", "fulfilled"]);
    expect(order.sort()).toEqual([1, 2, 3, 4]);
  });
});

describe("Slots hand-over", () => {
  it("never lets a newcomer take a slot that is being handed to a waiting task", async () => {
    const { Slots } = await import("../src/main/cloudflare");
    const slots = new Slots(1);
    let running = 0;
    let most = 0;
    const task = () => slots.run(async () => {
      running++;
      most = Math.max(most, running);
      await Promise.resolve();
      running--;
    });
    const first = task();
    const second = task(); // waits
    await first;
    const third = task(); // arrives while the slot is being handed to `second`
    await Promise.all([second, third]);
    expect(most).toBe(1);
  });
});

describe("withPageFallback", () => {
  const challenged = () => response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" });

  it("gives the page a browser window loaded when plain requests still get the challenge", async () => {
    const { withPageFallback } = await import("../src/main/cloudflare");
    const render = vi.fn(async () => ({ html: "<html><body>Trust Score 99%</body></html>", status: 200 }));
    const f = withPageFallback(async () => challenged(), render);
    const res = await f("https://csrep.gg/player/1", { headers: { Accept: "text/html" } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Trust Score");
    expect(render).toHaveBeenCalledWith("https://csrep.gg/player/1");
  });

  it("leaves a request that got its page alone", async () => {
    const { withPageFallback } = await import("../src/main/cloudflare");
    const render = vi.fn(async () => ({ html: "x", status: 200 }));
    const f = withPageFallback(async () => response("real"), render);
    expect(await (await f("https://csrep.gg/player/1", { headers: { Accept: "text/html" } })).text()).toBe("real");
    expect(render).not.toHaveBeenCalled();
  });

  it("only stands in for page requests, not for API or fragment requests", async () => {
    const { withPageFallback } = await import("../src/main/cloudflare");
    const render = vi.fn(async () => ({ html: "x", status: 200 }));
    const f = withPageFallback(async () => challenged(), render);
    const res = await f("https://csrep.gg/api/players?ids=1", { headers: { Accept: "application/json" } });
    expect(res.status).toBe(403);
    expect(render).not.toHaveBeenCalled();
  });

  it("gives back the challenge when the window couldn't load the page either", async () => {
    const { withPageFallback } = await import("../src/main/cloudflare");
    const f = withPageFallback(async () => challenged(), async () => null);
    const res = await f("https://csrep.gg/player/1", { headers: { Accept: "text/html" } });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("_cf_chl_opt");
  });
});

describe("WindowBudget", () => {
  it("lets a site's pages through up to its number, and again once the time is over", async () => {
    const { WindowBudget } = await import("../src/main/cloudflare");
    let now = 1_000_000;
    const b = new WindowBudget({ "csrep.gg": { pages: 2, perMs: 60_000 } }, () => now);
    expect([b.take("csrep.gg"), b.take("csrep.gg"), b.take("csrep.gg")]).toEqual([true, true, false]);
    now += 30_000;
    expect(b.take("csrep.gg")).toBe(false);
    now += 31_000;
    expect([b.take("csrep.gg"), b.take("csrep.gg"), b.take("csrep.gg")]).toEqual([true, true, false]);
  });

  it("leaves a site alone for its whole time once it said it was too much", async () => {
    const { WindowBudget } = await import("../src/main/cloudflare");
    let now = 1_000_000;
    const b = new WindowBudget({ "csrep.gg": { pages: 5, perMs: 60_000 } }, () => now);
    b.take("csrep.gg");
    b.refused("csrep.gg");
    now += 59_000;
    expect(b.take("csrep.gg")).toBe(false);
    now += 2_000;
    expect(b.take("csrep.gg")).toBe(true);
  });

  it("doesn't limit a site without a number", async () => {
    const { WindowBudget } = await import("../src/main/cloudflare");
    const b = new WindowBudget({}, () => 0);
    b.refused("csst.at");
    for (let i = 0; i < 50; i++) expect(b.take("csst.at")).toBe(true);
  });
});

describe("withPageFallback for a site that answers only a window", () => {
  const ask = { headers: { Accept: "text/html" } };
  const setup = async (rendered: () => { html: string; status: number } | null) => {
    const { withPageFallback } = await import("../src/main/cloudflare");
    let now = 0;
    const plain = vi.fn(async () => response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" }));
    const render = vi.fn(async () => rendered());
    return { f: withPageFallback(plain, render, () => now), plain, render, wait: (ms: number) => { now += ms; } };
  };

  it("stops sending the requests that only get the challenge, and tries one again after an hour", async () => {
    const { f, plain, render, wait } = await setup(() => ({ html: "page", status: 200 }));
    for (let i = 1; i <= 3; i++) expect(await (await f(`https://csrep.gg/player/${i}`, ask)).text()).toBe("page");
    expect(plain).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(3);
    await f("https://csst.at/profile/1", ask); // another site is asked its own way
    expect(plain).toHaveBeenCalledTimes(2);
    wait(61 * 60_000);
    await f("https://csrep.gg/player/4", ask);
    expect(plain).toHaveBeenCalledTimes(3);
  });

  it("asks plainly again as soon as the window is turned away too", async () => {
    let page: { html: string; status: number } | null = { html: "page", status: 200 };
    const { f, plain } = await setup(() => page);
    await f("https://csrep.gg/player/1", ask);
    page = null;
    expect((await f("https://csrep.gg/player/2", ask)).status).toBe(403);
    expect(plain).toHaveBeenCalledTimes(2);
  });

  it("passes on what the site said to the window: no such page, or too many requests", async () => {
    for (const status of [404, 429]) {
      const { f } = await setup(() => ({ html: "sorry", status }));
      expect((await f("https://csrep.gg/player/1", ask)).status).toBe(status);
    }
  });
});

describe("withChallengeSolver's second request", () => {
  it("gets a timeout of its own, not the caller's, which may have run down while the window solved the challenge", async () => {
    const { withChallengeSolver: wrap } = await import("../src/main/cloudflare");
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetchFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal);
      return signals.length === 1 ? response(CHALLENGE_HTML, 403, { "cf-mitigated": "challenge" }) : response("page");
    });
    const caller = AbortSignal.abort(); // as if its 20 s had passed during the solve
    const res = await wrap(fetchFn, async () => true)("https://csst.at/profile/1", { signal: caller });
    expect(await res.text()).toBe("page");
    expect(signals[1]).not.toBe(caller);
    expect(signals[1]?.aborted).toBe(false);
  });
});
