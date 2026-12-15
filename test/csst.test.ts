import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CsstSite, type CsstOptions } from "../src/main/csst";
import { dataOf } from "../src/main/player-source";

const ID_A = "76561198000000001";
const ID_B = "76561198000000002";
const S1MPLE = "76561198034202275";
const FRAGMENT = readFileSync(join(process.cwd(), "fixtures/csst-leetify-extra.html"), "utf8");
const FULL = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8").replaceAll(S1MPLE, ID_A);
const WITHOUT_PREMIER = FULL.replace(/Premier rating over the last/g, "Premier pending");

const site = (fetchImpl: (url: string, init?: RequestInit) => Promise<Response>, render?: CsstOptions["render"]) =>
  new CsstSite({ fetchImpl: fetchImpl as CsstOptions["fetchImpl"], render, delayMs: 0 });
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
    expect(dataOf(out.get(ID_A))?.leetify?.rating?.aim).toBe(96.6);
    expect(dataOf(out.get(ID_A))?.summary).toMatchObject({ premier: 26235, faceitElo: 3669, faceitLevel: 10 });
    expect(out.get(ID_B)).toEqual({ kind: "nothing" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("still parses the older leetify-extra fragment when that is what came back", async () => {
    expect((await page(showing(FRAGMENT)))?.leetify).not.toBeNull();
  });

  it("a page with nothing to read on it knows nothing about the player", async () => {
    expect((await showing("<html><body>hello</body></html>").lookup([ID_A])).get(ID_A)).toEqual({ kind: "nothing" });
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
        .replace("7.62°", "7.62° Better than 32%")
        .replace(">461ms<", ">461ms Better than 32<");
      const got = await page(showing(WITHOUT_PREMIER, async () => shown));
      expect(got?.summary).toMatchObject({ premier: 26235, preaim: 7.62, reactionMs: 461 });
      expect(got?.leetify?.stats?.preaim).toBe(7.62);
    });

    it("opens it for the Leetify numbers too, when csst.at hasn't loaded them yet", async () => {
      const noLeetify = FULL.replace(new RegExp(`id="leetify-(aim|preaim|reaction-time|kd)-${ID_A}"`, "g"), 'id="pending"');
      const render = vi.fn(async () => FULL);
      expect((await page(showing(noLeetify, render)))?.summary).toMatchObject({ aim: 96.6, preaim: 7.62, reactionMs: 461 });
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

    it("keeps the fetched data when the window can't show the page", async () => {
      expect((await page(showing(WITHOUT_PREMIER, async () => null)))?.summary).toMatchObject({ premier: null, faceitElo: 3669 });
      expect((await page(showing(WITHOUT_PREMIER, async () => { throw new Error("window closed"); })))?.summary).toMatchObject({ faceitElo: 3669 });
    });
  });
});
