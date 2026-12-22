import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CSST_READY, CSST_RENDER_MS, CsstSite, type CsstOptions } from "../src/main/csst";
import { dataOf } from "../src/main/player-source";

const ID_A = "76561198000000001";
const ID_B = "76561198000000002";
const S1MPLE = "76561198034202275";
const FULL = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_A);
/** The Leetify block before its numbers have arrived: they come in a request of their own. */
const LEETIFY_LOADING = readFileSync(join(process.cwd(), "fixtures/csst-leetify-loading.html"), "utf8").replaceAll(S1MPLE, ID_A);
const HALF_LOADED = FULL.replace(/<div[^>]*data-slot="leetify"[\s\S]*?(?=<div[^>]*data-slot="faceit")/, () => LEETIFY_LOADING);
const WITHOUT_PREMIER = FULL.replace(/Premier rating over the last/g, "Premier pending");

/** A clock three minutes on at every look, so each try counts (they count at most once in two minutes). */
const stepping = () => { let t = 0; return () => (t += 3 * 60_000); };
const site = (fetchImpl: (url: string, init?: RequestInit) => Promise<Response>, render?: CsstOptions["render"], now = stepping()) =>
  new CsstSite({ fetchImpl: fetchImpl as CsstOptions["fetchImpl"], render, delayMs: 0, now });
const showing = (html: string, render?: CsstOptions["render"]) => site(async () => new Response(html), render);
const page = async (csst: CsstSite, id = ID_A) => dataOf((await csst.lookup([id])).get(id));

describe("CsstSite", () => {
  it("reads the Leetify numbers and the summary from one request for the player's page", async () => {
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("HX-Request")).toBeNull();
      expect(headers.get("Accept")).toContain("text/html");
      return url === `https://csst.at/profile/${ID_A}` ? new Response(FULL) : new Response("Not Found", { status: 404 });
    });
    const out = await site(fetchSpy).lookup([ID_A, ID_B]);
    expect(dataOf(out.get(ID_A))?.leetify?.rating?.aim).toBe(98.3);
    expect(dataOf(out.get(ID_A))?.summary).toMatchObject({ premier: 26235, faceitElo: 3669, faceitLevel: 10 });
    expect(out.get(ID_B)?.kind).toBe("data");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("looks twice more for a player csst.at is only starting to load (404) before it takes that for an answer", async () => {
    const gone = site(async () => new Response("Loading profile…", { status: 404 }));
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push((await gone.lookup([ID_A])).get(ID_A));
    const later = { kind: "data", data: { summary: null, leetify: null }, unfinished: true };
    expect(answers).toEqual([later, later, { kind: "nothing" }]);
  });

  it("counts the 404s at most once in two minutes, so a lobby asking every 15 seconds doesn't use them up", async () => {
    let t = 0;
    const gone = site(async () => new Response("Loading profile…", { status: 404 }), undefined, () => t);
    for (let i = 0; i < 6; i++, t += 15_000) expect((await gone.lookup([ID_A])).get(ID_A)).toMatchObject({ unfinished: true });
  });

  it("a page with nothing to read on it knows nothing about the player", async () => {
    expect((await showing("<html><body>hello</body></html>").lookup([ID_A])).get(ID_A)).toEqual({ kind: "nothing" });
  });

  it("opens the window for a page that has nothing but loading blocks yet, rather than taking it for no statistics", async () => {
    // Two players of 2026-12-22: csst.at had never shown them, so every block said "Still loading…".
    const block = (slot: string) => `<div class="profile-slot" data-slot="${slot}"><div class="provider-loader">Still loading…</div></div>`;
    const fresh = `<html><body>${["leetify", "faceit", "cstracker"].map(block).join("")}</body></html>`;
    const render = vi.fn(async () => FULL);
    expect((await page(showing(fresh, render)))?.summary).toMatchObject({ aim: 98.3, premier: 26235 });
    expect(render).toHaveBeenCalledTimes(1);
    // The window didn't get there: asked again later, not settled.
    for (const shown of [null, fresh]) expect((await showing(fresh, async () => shown).lookup([ID_A])).get(ID_A)).toMatchObject({ kind: "data", unfinished: true });
  });

  it("counts the 404s apart from the windows that didn't finish", async () => {
    const loading = ["leetify", "faceit"].map((s) => `<div data-slot="${s}"><div class="provider-loader"></div></div>`).join("");
    let asked = 0;
    const render = vi.fn(async () => null);
    const csst = site(async () => (++asked <= 2 ? new Response("Loading profile…", { status: 404 }) : new Response(loading)), render);
    for (let i = 0; i < 4; i++) expect((await csst.lookup([ID_A])).get(ID_A)).toMatchObject({ unfinished: true });
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("keeps the numbers a window showed when the next one fails, and a number's colour with its number", async () => {
    const noPremier = FULL.replace(/Premier rating over the last/g, "Premier pending"), shown: (string | null)[] = [noPremier.replace('data-slot="cstracker"', 'data-slot="cstracker"><i class="provider-loader"></i'), null];
    const csst = showing(HALF_LOADED.replace(/Premier rating over the last/g, "Premier pending"), async () => shown.shift() ?? null);
    const first = (await page(csst))?.summary, second = (await page(csst))?.summary;
    expect([first?.aim, second?.aim, second?.reactionMs]).toEqual([98.3, 98.3, first?.reactionMs]);
    expect(second?.tones).toEqual(first?.tones);
  });

  it("stops at Cloudflare's challenge", async () => {
    const out = await site(async () => new Response("<title>Just a moment...</title>", { status: 403, headers: { "cf-mitigated": "challenge" } })).lookup([ID_A, ID_B]);
    expect(out.get(ID_A)).toMatchObject({ kind: "missed", reason: "check" });
    expect(out.get(ID_B)).toMatchObject({ kind: "missed", reason: "check" });
  });

  it("keeps the others' answers when one player's request fails", async () => {
    const out = await site(async (url) => {
      if (url.includes(ID_A)) return new Response(FULL);
      throw new Error("ECONNRESET");
    }).lookup([ID_A, ID_B]);
    expect(out.get(ID_A)?.kind).toBe("data");
    expect(out.get(ID_B)).toMatchObject({ kind: "missed", reason: "unavailable", detail: expect.stringContaining("ECONNRESET") });
  });

  describe("what the page loads only in a browser", () => {
    it("opens the page in a window for Premier when the fetched page doesn't have it yet", async () => {
      const render = vi.fn(async () => FULL);
      expect((await page(showing(WITHOUT_PREMIER, render)))?.summary?.premier).toBe(26235);
      expect(render).toHaveBeenCalledWith(`https://csst.at/profile/${ID_A}`);
    });

    it("takes only what the fetched page lacked from the window, never overwriting what it read", async () => {
      // The page in a browser adds the pro comparison to the stats: their last number is no longer the stat.
      const shown = FULL
        .replace(`id="leetify-preaim-${ID_A}"`, `id="leetify-preaim-${ID_A}" data-x="1"`)
        .replace("7.08°", "7.08° Better than 32%")
        .replace(">454ms<", ">454ms Better than 32<");
      const got = await page(showing(WITHOUT_PREMIER, async () => shown));
      expect(got?.summary).toMatchObject({ premier: 26235, preaim: 7.08, reactionMs: 454 });
      expect(got?.leetify?.stats?.preaim).toBe(7.08);
    });

    it("takes the FACEIT block from the window when the fetched page was still loading it", async () => {
      const faceitLoading = FULL.replace(/(<div[^>]*data-slot="faceit">)[\s\S]*?(?=<div[^>]*data-slot="cstracker")/, '$1<div class="provider-loader"></div></div>');
      const got = await page(showing(faceitLoading, async () => FULL));
      expect(got?.summary).toMatchObject({ faceitPending: false, faceitLevel: 10, faceitLastMatch: "2026-11-11T20:42:05+00:00" });
    });

    it("opens it for the Leetify numbers too, when csst.at hasn't loaded them yet", async () => {
      const noLeetify = FULL.replace(new RegExp(`id="leetify-(aim|preaim|reaction-time|kd)-${ID_A}"`, "g"), 'id="pending"');
      const render = vi.fn(async () => FULL);
      expect((await page(showing(noLeetify, render)))?.summary).toMatchObject({ aim: 98.3, preaim: 7.08, reactionMs: 454 });
      expect(render).toHaveBeenCalledTimes(1);
    });

    it("opens no window when the fetched page has it all", async () => {
      const render = vi.fn(async () => FULL);
      await page(showing(FULL, render));
      expect(render).not.toHaveBeenCalled();
    });

    it("opens no second window for a player whose page had no Premier in the first one either (unranked)", async () => {
      const render = vi.fn(async () => WITHOUT_PREMIER);
      const csst = showing(WITHOUT_PREMIER, render);
      await page(csst);
      await page(csst);
      expect(render).toHaveBeenCalledTimes(1);
    });

    it("marks the answer unfinished when the window showed the page half loaded, or not at all, and looks again", async () => {
      const shown = [null, HALF_LOADED, FULL];
      const render = vi.fn(async () => shown.shift() ?? null);
      const csst = showing(HALF_LOADED, render);
      const answers = [];
      for (let i = 0; i < 3; i++) answers.push((await csst.lookup([ID_A])).get(ID_A));
      expect(answers.map((a) => a?.kind === "data" && !!a.unfinished)).toEqual([true, true, false]);
      expect(dataOf(answers[2])?.summary?.aim).toBe(98.3);
    });

    it("isn't kept waiting by a spinner in a block it doesn't read (the match history)", async () => {
      const unranked = WITHOUT_PREMIER.replace('data-slot="matches">', 'data-slot="matches"><div class="provider-loader"></div>');
      const answer = (await showing(HALF_LOADED, async () => unranked).lookup([ID_A])).get(ID_A);
      expect(answer?.kind === "data" && answer.unfinished).toBeFalsy();
    });

    it("keeps the numbers a window showed while it opens no new one for the player, instead of the bare page", async () => {
      // An unranked player (no Premier): after a window, none is opened for them for hours, and the fetched page has no aim.
      const render = vi.fn(async () => WITHOUT_PREMIER);
      const csst = showing(HALF_LOADED.replace(/Premier rating over the last/g, "Premier pending"), render);
      expect((await page(csst))?.summary?.aim).toBe(98.3);
      expect((await page(csst))?.summary?.aim).toBe(98.3);
      expect(render).toHaveBeenCalledTimes(1);
    });

    it("stops opening windows for a player after three pages that never finished", async () => {
      const render = vi.fn(async () => HALF_LOADED);
      const csst = showing(HALF_LOADED, render);
      let last;
      for (let i = 0; i < 5; i++) last = (await csst.lookup([ID_A])).get(ID_A);
      expect(render).toHaveBeenCalledTimes(3);
      expect(last?.kind === "data" && last.unfinished).toBeFalsy();
    });

    it("keeps the fetched data when the window can't show the page", async () => {
      expect((await page(showing(WITHOUT_PREMIER, async () => null)))?.summary).toMatchObject({ premier: null, faceitElo: 3669 });
      expect((await page(showing(WITHOUT_PREMIER, async () => { throw new Error("window closed"); })))?.summary).toMatchObject({ faceitElo: 3669 });
    });
  });

  describe("CSST_READY, run in the page", () => {
    /** Runs the script on a page's HTML, `ms` after it was opened. */
    const ready = (html: string, ms = 1000) => {
      const querySelector = (selector: string) => {
        const from = html.indexOf(/data-slot="\w+"/.exec(selector)![0]);
        if (from === -1) return null;
        const to = html.indexOf('data-slot="', from + 1);
        return { innerHTML: html.slice(from, to === -1 ? undefined : to) };
      };
      return new Function("document", "performance", `return ${CSST_READY}`)({ querySelector }, { now: () => ms });
    };

    it("waits for the Leetify numbers, which come after their block", () => {
      expect(ready(HALF_LOADED)).toBe(false);
      expect(ready(FULL)).toBe(true);
    });

    it("waits for a block that is still a spinner: Leetify, FACEIT and cstracker (Premier)", () => {
      for (const slot of ["leetify", "faceit", "cstracker"])
        expect(ready(FULL.replace(new RegExp(`data-slot="${slot}"[^>]*>`), '$&<div class="provider-loader"></div>')), slot).toBe(false);
    });

    it("gives up waiting before the window is closed, so what did load is still read", () => {
      expect(ready(HALF_LOADED, CSST_RENDER_MS - 5000)).toBe(true);
    });
  });
});
