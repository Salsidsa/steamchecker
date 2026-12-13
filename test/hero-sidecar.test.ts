import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HERO_READY,
  checkHeroRuntime,
  configureHero,
  onHeroStatus,
  scrapeCsstAtProfiles,
  unexpectedHeroFailure,
  type HeroStatus,
} from "../src/main/leetify-hero";

const ID_A = "76561198000000001";
const ID_B = "76561198000000002";
const S1MPLE = "76561198034202275";
const SAMPLE_HTML = readFileSync(join(process.cwd(), "fixtures/csst-leetify-extra.html"), "utf8");

describe("browserless csst.at fallback", () => {
  afterEach(() => {
    configureHero({ fetchImpl: globalThis.fetch, origin: "https://csst.at" });
  });

  it("checkHeroRuntime reports ready immediately without an external browser", async () => {
    const seen: HeroStatus[] = [];
    const off = onHeroStatus((s) => seen.push(s));
    try {
      const status = await checkHeroRuntime();
      expect(status).toEqual(HERO_READY);
      expect(seen).toEqual([HERO_READY]);
    } finally {
      off();
    }
  });

  it("fetches the csst.at profile page and parses both the Leetify numbers and the summary", async () => {
    const page = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_A);
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(headers.get("HX-Request")).toBeNull();
      expect(headers.get("Accept")).toContain("text/html");
      if (url === `https://csst.at/profile/${ID_A}`) return new Response(page, { status: 200 });
      return new Response("Not Found", { status: 404 });
    });

    configureHero({ fetchImpl: fetchSpy as unknown as typeof fetch });
    const res = await scrapeCsstAtProfiles([ID_A, ID_B], 0);
    expect(res.status).toEqual(HERO_READY);
    expect(res.profiles.get(ID_A)?.rating?.aim).toBe(96.6);
    expect(res.summaries?.get(ID_A)).toMatchObject({ premier: 26235, faceitElo: 3669, faceitLevel: 10 });
    expect(res.profiles.has(ID_B)).toBe(false);
    expect(res.summaries?.has(ID_B)).toBe(false);
    expect(res.failed).toBeUndefined();
  });

  it("opens the page in a window for Premier when the fetched page doesn't have it yet", async () => {
    const full = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_A);
    const withoutPremier = full.replace(/Premier rating over the last/g, "Premier pending");
    const fetchSpy = vi.fn(async () => new Response(withoutPremier, { status: 200 }));
    const render = vi.fn(async () => full);
    configureHero({ fetchImpl: fetchSpy as unknown as typeof fetch, renderImpl: render });
    try {
      const res = await scrapeCsstAtProfiles([ID_A], 0);
      expect(render).toHaveBeenCalledWith(`https://csst.at/profile/${ID_A}`);
      expect(res.summaries?.get(ID_A)?.premier).toBe(26235);
    } finally {
      configureHero({ renderImpl: null });
    }
  });

  it("takes only what the fetched page lacked from the rendered one, never overwriting what it read", async () => {
    const full = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_A);
    const withoutPremier = full.replace(/Premier rating over the last/g, "Premier pending");
    // The page in a browser adds the pro comparison to the stats: their last number is no longer the stat.
    const rendered = full
      .replace(`id="leetify-preaim-${ID_A}"`, `id="leetify-preaim-${ID_A}" data-x="1"`)
      .replace("7.62°", "7.62° Better than 32%")
      .replace(">461ms<", ">461ms Better than 32<");
    configureHero({ fetchImpl: (async () => new Response(withoutPremier, { status: 200 })) as unknown as typeof fetch, renderImpl: async () => rendered });
    try {
      const res = await scrapeCsstAtProfiles([ID_A], 0);
      expect(res.summaries?.get(ID_A)).toMatchObject({ premier: 26235, preaim: 7.62, reactionMs: 461 });
      expect(res.profiles.get(ID_A)?.stats?.preaim).toBe(7.62);
    } finally {
      configureHero({ renderImpl: null });
    }
  });

  it("opens the page in a window when the fetched page has no Leetify numbers yet (csst.at loads them later)", async () => {
    const full = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_A);
    const noLeetify = full.replace(new RegExp(`id="leetify-(aim|preaim|reaction-time|kd)-${ID_A}"`, "g"), 'id="pending"');
    const render = vi.fn(async () => full);
    configureHero({ fetchImpl: (async () => new Response(noLeetify, { status: 200 })) as unknown as typeof fetch, renderImpl: render });
    try {
      const res = await scrapeCsstAtProfiles(["76561198000000777".replace("777", "777")].map(() => ID_A), 0);
      expect(render).toHaveBeenCalledTimes(1);
      expect(res.summaries?.get(ID_A)).toMatchObject({ aim: 96.6, preaim: 7.62, reactionMs: 461 });
    } finally {
      configureHero({ renderImpl: null });
    }
  });

  it("doesn't open a window when the fetched page already has Premier", async () => {
    const full = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_A);
    const render = vi.fn(async () => full);
    configureHero({ fetchImpl: (async () => new Response(full, { status: 200 })) as unknown as typeof fetch, renderImpl: render });
    try {
      await scrapeCsstAtProfiles([ID_A], 0);
      expect(render).not.toHaveBeenCalled();
    } finally {
      configureHero({ renderImpl: null });
    }
  });

  it("doesn't open the window again for a player whose page had no Premier even after rendering", async () => {
    const ID_C = "76561198000000003";
    const full = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_C);
    const withoutPremier = full.replace(/Premier rating over the last/g, "Premier pending");
    const render = vi.fn(async () => withoutPremier); // unranked: the window has no Premier either
    configureHero({ fetchImpl: (async () => new Response(withoutPremier, { status: 200 })) as unknown as typeof fetch, renderImpl: render });
    try {
      await scrapeCsstAtProfiles([ID_C], 0);
      await scrapeCsstAtProfiles([ID_C], 0);
      expect(render).toHaveBeenCalledTimes(1);
    } finally {
      configureHero({ renderImpl: null });
    }
  });

  it("keeps the fetched data when the window can't show the page", async () => {
    const full = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_A);
    const withoutPremier = full.replace(/Premier rating over the last/g, "Premier pending");
    configureHero({ fetchImpl: (async () => new Response(withoutPremier, { status: 200 })) as unknown as typeof fetch, renderImpl: async () => null });
    try {
      const res = await scrapeCsstAtProfiles([ID_A], 0);
      expect(res.summaries?.get(ID_A)).toMatchObject({ premier: null, faceitElo: 3669 });
    } finally {
      configureHero({ renderImpl: null });
    }
  });

  it("still parses the older leetify-extra fragment when that is what came back", async () => {
    const fetchSpy = vi.fn(async () => new Response(SAMPLE_HTML, { status: 200 }));
    configureHero({ fetchImpl: fetchSpy as unknown as typeof fetch });
    const res = await scrapeCsstAtProfiles([ID_A], 0);
    expect(res.profiles.has(ID_A)).toBe(true);
  });

  it("marks fallback unavailable when all players hit a Cloudflare 403 challenge", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response("<html><title>Just a moment...</title></html>", {
        status: 403,
        headers: { "content-type": "text/html", "cf-mitigated": "challenge" },
      }),
    );

    configureHero({ fetchImpl: fetchSpy as unknown as typeof fetch });
    const res = await scrapeCsstAtProfiles([ID_A], 0);
    expect(res.profiles.size).toBe(0);
    expect(res.status.state).toBe("unavailable");
    expect(res.status.problem).toBe("site-unreachable");
    expect(res.status.reason).toContain("Cloudflare challenge");
  });

  it("returns partial results and failed map when only one player fails", async () => {
    const fetchSpy = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes(ID_A)) return new Response(SAMPLE_HTML, { status: 200 });
      throw new Error("ECONNRESET");
    });

    configureHero({ fetchImpl: fetchSpy as unknown as typeof fetch });
    const res = await scrapeCsstAtProfiles([ID_A, ID_B], 0);
    expect(res.status).toEqual(HERO_READY);
    expect(res.profiles.has(ID_A)).toBe(true);
    expect(res.failed?.get(ID_B)).toContain("ECONNRESET");
  });

  it("unexpectedHeroFailure turns an exception into a status instead of throwing", () => {
    const status = unexpectedHeroFailure(new Error("kaboom"));
    expect(status.state).toBe("unavailable");
    expect(status.problem).toBe("crashed");
    expect(status.reason).toContain("kaboom");
  });
});
