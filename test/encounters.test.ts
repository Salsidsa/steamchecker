import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EncounterBook } from "../src/main/encounters";
import type { MatchState, RosterPlayer } from "../src/shared/types";

const DAY = 86_400_000, HOUR = 3_600_000;
const ID = (n: number) => String(76561198000000000n + BigInt(n));
const ME = ID(0);
const player = (n: number, over: Partial<RosterPlayer> = {}): RosterPlayer => ({ slot: n, name: `p${n}`, steamId: ID(n), side: null, isLocal: n === 0, ...over });
const match = (ns: number[], over: Partial<MatchState> = {}): MatchState =>
  ({ map: "de_mirage", mode: "competitive", phase: "live", localSteamId: ME, players: [player(0), ...ns.map((n) => player(n))], ...over });

let dir: string, file: string, now: number;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "encounters-"));
  file = join(dir, "encounters.json");
  now = Date.parse("2026-12-18T20:00:00Z");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const open = () => new EncounterBook(file, () => now);

describe("EncounterBook", () => {
  it("says nothing about a first meeting while it lasts, and counts it from the next match on", () => {
    const book = open();
    book.seen(match([1, 2]));
    expect(book.before(ID(1))).toBeNull();

    const first = now;
    now += 5 * DAY;
    book.seen(match([1, 3], { map: "de_nuke" }));
    expect(book.before(ID(1))).toEqual({ times: 1, last: first });
    expect(book.before(ID(3))).toBeNull();

    const second = now;
    now += DAY;
    book.seen(match([1], { map: "de_dust2" }));
    expect(book.before(ID(1))).toEqual({ times: 2, last: second });
  });

  it("is one meeting per match, however often the match is announced and whoever is found late", () => {
    const book = open();
    for (const found of [[1], [1, 2], [1, 2, 3], [1, 2, 3]]) {
      book.seen(match(found));
      now += 5 * 60_000;
    }
    now += DAY;
    book.seen(match([1, 2, 3], { map: "de_nuke" }));
    for (const n of [1, 2, 3]) expect(book.before(ID(n))?.times).toBe(1);
  });

  it("is still the same match after the app (or CS2) was restarted in the middle of it", () => {
    open().seen(match([1, 2, 3]));
    now += 20 * 60_000;
    const again = open();
    again.seen(match([1, 2]));
    expect(again.before(ID(1))).toBeNull();
    now += DAY;
    again.seen(match([1], { map: "de_nuke" }));
    expect(again.before(ID(1))?.times).toBe(1);
  });

  it("is another match on the same map with other players, or hours later with the same ones", () => {
    const book = open();
    book.seen(match([1, 2, 3, 4, 5]));
    now += HOUR;
    book.seen(match([1, 6, 7, 8, 9]));
    expect(book.before(ID(1))?.times).toBe(1);
    now += 3 * HOUR;
    book.seen(match([1, 6, 7, 8, 9]));
    expect(book.before(ID(1))?.times).toBe(2);
  });

  it("is another match with the same friends on the same map, however few strangers are listed yet", () => {
    const book = open(), withFriends = (ns: number[]) => { const m = match([1, 2, 3, ...ns]); return { ...m, players: m.players.map((p) => ({ ...p, friend: [1, 2, 3].some((n) => p.steamId === ID(n)) })) }; };
    book.seen(withFriends([4, 5, 6, 7]));
    now += HOUR;
    book.seen(withFriends([14, 15]));
    book.seen(withFriends([14, 15, 16, 17]));
    now += 90 * 60_000; // two hours after the first match began
    book.seen(withFriends([14, 15, 16, 17]));
    expect(book.before(ID(14))).toBeNull();
    expect(book.before(ID(4))?.times).toBe(1);
  });

  it("counts Premier and Competitive only", () => {
    const book = open();
    for (const mode of ["deathmatch", "casual", "scrimcomp2v2", "retakes", null]) book.seen(match([1], { mode }));
    book.seen(match([2], { mode: "premier", map: "de_anubis" }));
    now += DAY;
    book.seen(match([1, 2], { map: "de_nuke" }));
    expect(book.before(ID(1))).toBeNull();
    expect(book.before(ID(2))?.times).toBe(1);
  });

  it("leaves out us, players without a Steam ID, and friends who are only a guess", () => {
    const book = open();
    book.seen(match([1], { players: [player(0), player(1), player(2, { steamId: null }), player(3, { via: "profile" })] }));
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8")).players)).toEqual([ID(1)]);
  });

  it("forgets a player taken off the list: they weren't in this match, but may have been in earlier ones", () => {
    const book = open();
    book.seen(match([1, 2]));
    const first = now;
    now += DAY;
    book.seen(match([1, 2], { map: "de_nuke" }));
    book.forget(ID(1));
    book.forget(ID(9)); // never seen
    now += DAY;
    book.seen(match([1, 2], { map: "de_dust2" }));
    expect(book.before(ID(1))).toEqual({ times: 1, last: first });
    expect(book.before(ID(2))?.times).toBe(2);
  });

  it("keeps a year", () => {
    const book = open();
    book.seen(match([1]));
    now += 300 * DAY;
    book.seen(match([1], { map: "de_nuke" }));
    now += 100 * DAY;
    const later = open();
    later.seen(match([1], { map: "de_dust2" }));
    expect(later.before(ID(1))?.times).toBe(1);
    expect(JSON.parse(readFileSync(file, "utf8")).players[ID(1)]).toHaveLength(2);
  });

  it("starts empty with an unreadable file, and keeps that file aside", () => {
    writeFileSync(file, "{ not json");
    const book = open();
    expect(book.before(ID(1))).toBeNull();
    book.seen(match([1]));
    expect(JSON.parse(readFileSync(file, "utf8")).players[ID(1)]).toHaveLength(1);
    expect(readdirSync(dir).some((f) => f.startsWith("encounters") && f.includes("broken"))).toBe(true);
  });

  it("ignores entries that make no sense", () => {
    writeFileSync(file, JSON.stringify({ version: 1, current: "x", players: { [ID(1)]: [now - DAY, "yesterday", null], nobody: [now], [ID(2)]: "often" } }));
    const book = open();
    expect(book.before(ID(1))?.times).toBe(1);
    expect(book.before("nobody")).toBeNull();
    expect(book.before(ID(2))).toBeNull();
  });

  it("works without its folder, and makes it", () => {
    file = join(dir, "data", "encounters.json");
    open().seen(match([1]));
    expect(existsSync(file)).toBe(true);
  });
});
