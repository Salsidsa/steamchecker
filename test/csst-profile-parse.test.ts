import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCsstProfile } from "../src/main/csst-profile-parse";

const S1MPLE = "76561198034202275";
const PROFILE_HTML = readFileSync(join(process.cwd(), "fixtures/csst-profile.html"), "utf8");

describe("parseCsstProfile (csst.at/profile/<id>)", () => {
  const p = parseCsstProfile(PROFILE_HTML, S1MPLE);

  it("reads the player's name from the page title", () => {
    expect(p?.name).toBe("s1mple");
  });

  it("reads the current Premier rating and the top of its range", () => {
    expect(p?.premier).toBe(26235);
    expect(p?.premierPeak).toBe(26979);
  });

  it("reads the CS2 FACEIT block", () => {
    expect(p).toMatchObject({
      faceitElo: 3669,
      faceitLevel: 10,
      faceitMatches: 5811,
      faceitWinrate: 53.76,
      faceitKd: 1.36,
      faceitHsPct: 48,
      faceitAdr: 91,
      faceitLastMatch: "2026-11-11T20:42:05+00:00",
    });
  });

  it("reads the Steam block", () => {
    expect(p).toMatchObject({
      steamCreatedAt: "2010-11-27T13:20:08+00:00",
      xpLevel: 213,
      commendations: 755 + 756 + 749,
      country: "UA",
    });
  });

  it("reads the Leetify numbers csst.at mirrors", () => {
    expect(p).toMatchObject({
      aim: 98.3,
      preaim: 7.08,
      reactionMs: 454,
      leetifyRating: 3,
      hsKills: 49.8,
    });
  });

  it("reads the colour csst.at gives aim, preaim and time to damage: orange, red, or none", () => {
    expect(p?.tones).toEqual({ aim: "orange", preaim: "orange" }); // 98.3 and 7.08°; 454 ms is white
    const red = PROFILE_HTML.replace(/(id="leetify-reaction-time-[\s\S]*?)text-white/, "$1text-red-500");
    expect(parseCsstProfile(red, S1MPLE)?.tones?.reaction).toBe("red");
  });

  it("says when the FACEIT block hasn't loaded, which is not the same as no FACEIT", () => {
    expect(p?.faceitPending).toBe(false);
    const loading = PROFILE_HTML.replace(/(<div[^>]*data-slot="faceit">)[\s\S]*?(?=<div[^>]*data-slot="cstracker")/, '$1<div class="provider-loader"></div></div>');
    expect(parseCsstProfile(loading, S1MPLE)).toMatchObject({ faceitPending: true, faceitLevel: null, faceitLastMatch: null });
    expect(parseCsstProfile(PROFILE_HTML.replace('data-slot="faceit"', 'data-slot="renamed"'), S1MPLE)?.faceitPending).toBe(true);
  });

  it("leaves out the level 0 and Elo 0 csst.at shows for an account with too few FACEIT matches", () => {
    const at = PROFILE_HTML.indexOf('data-header-rank="faceit"');
    const unranked = PROFILE_HTML.slice(0, at)
      + PROFILE_HTML.slice(at).replace(/(data-header-rank="faceit"[^>]*>\s*)[\d,]+/, "$10").replace(/alt="Faceit level \d+"/gi, 'alt="Faceit level 0"');
    const r = parseCsstProfile(unranked, S1MPLE);
    expect(r?.faceitElo).toBeNull();
    expect(r?.faceitLevel).toBeNull();
    expect(r?.faceitMatches).toBe(5811);
  });

  it("is null for Cloudflare's challenge page", () => {
    const challenge = `<html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={}</script></body></html>`;
    expect(parseCsstProfile(challenge, S1MPLE)).toBeNull();
  });

  it("is null for a page with nothing about the player", () => {
    expect(parseCsstProfile("<html><head><title>csst.at</title></head><body>Not found</body></html>", S1MPLE)).toBeNull();
    expect(parseCsstProfile("", S1MPLE)).toBeNull();
  });

  it("leaves out what a sparse profile doesn't have, without guessing", () => {
    const sparse = `<html><head><title>newbie — CS2 Stats | csst.at</title></head><body>
      <div id="xp-level-${S1MPLE}"><p>XP level</p><span><span>12</span></span></div>
      <div><p>Registered</p><p><span><time datetime="2024-01-02T03:04:05+00:00">Jan 2, 2024</time></span></p></div>
      <div id="commendations-${S1MPLE}"><p>Commendations</p></div>
    </body></html>`;
    const r = parseCsstProfile(sparse, S1MPLE);
    expect(r).toMatchObject({ name: "newbie", xpLevel: 12, steamCreatedAt: "2024-01-02T03:04:05+00:00" });
    expect(r?.premier).toBeNull();
    expect(r?.faceitElo).toBeNull();
    expect(r?.faceitLevel).toBeNull();
    expect(r?.commendations).toBeNull();
    expect(r?.aim).toBeNull();
  });
});

describe("parseCsstProfile K/D", () => {
  it("reads the Leetify K/D csst.at shows", () => {
    expect(parseCsstProfile(PROFILE_HTML, S1MPLE)?.kd).toBe(1.27);
  });
});
