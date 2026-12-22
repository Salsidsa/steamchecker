// Who was met in earlier matches: the times of the Premier and Competitive matches each player was in, kept for a year in
// encounters.json in the app's data folder. Only Steam IDs and times, and only on this PC.

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Encounters, MatchState } from "../shared/types";
import { warn } from "./logger";

const KEEP_MS = 365 * 86_400_000;
/** A match announced again this long after it began, with the same players, is still that match (the app was restarted). */
const SAME_MATCH_MS = 2 * 60 * 60_000;
const STEAM64_RE = /^\d{17}$/;
const VERSION = 1;

/** The match going on, as far as telling it from the next one needs. `at` is when it was first seen, and its name in `times`. */
interface CurrentMatch {
  map: string | null;
  at: number;
  players: Set<string>;
}

export class EncounterBook {
  /** Steam ID → the matches that player was in, each by the time it was first seen (ms). Older ones go when the app starts. */
  private readonly times = new Map<string, number[]>();
  private current: CurrentMatch | null = null;

  constructor(private readonly file: string, private readonly now: () => number = Date.now) {
    this.load();
  }

  /** The match as just announced. It is announced every few seconds, and its players turn up one after another. */
  seen(m: MatchState): void {
    if (!isCounted(m.mode)) return;
    const ids = m.players.flatMap((p) =>
      p.steamId && STEAM64_RE.test(p.steamId) && !p.isLocal && p.steamId !== m.localSteamId && p.via !== "profile" ? [p.steamId] : []);
    if (ids.length === 0) return;
    if (!this.current || !this.isCurrent(this.current, m.map, ids, new Set(m.players.flatMap((p) => (p.friend && p.steamId ? [p.steamId] : []))))) this.current = { map: m.map, at: this.now(), players: new Set() };
    const { at, players } = this.current;
    const fresh = ids.filter((id) => !players.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) {
      players.add(id);
      this.times.set(id, [...(this.times.get(id) ?? []), at]);
    }
    this.save();
  }

  /** The player was taken off the list: they aren't in this match after all. */
  forget(steamId: string): void {
    if (!this.current?.players.delete(steamId)) return;
    const at = this.current.at;
    this.times.set(steamId, (this.times.get(steamId) ?? []).filter((t) => t !== at));
    this.save();
  }

  /** The matches before this one the player was in; null when there were none. */
  before(steamId: string): Encounters | null {
    const earlier = (this.times.get(steamId) ?? []).filter((t) => t !== this.current?.at);
    return earlier.length ? { times: earlier.length, last: Math.max(...earlier) } : null;
  }

  /** By the strangers in it, when there are any: friends go from one match to the next together. */
  private isCurrent(c: CurrentMatch, map: string | null, ids: string[], friends: ReadonlySet<string>): boolean {
    if (c.map && map && c.map !== map) return false;
    if (this.now() - c.at > SAME_MATCH_MS) return false;
    const now = ids.filter((id) => !friends.has(id)), before = [...c.players].filter((id) => !friends.has(id));
    if (!now.length || !before.length) return ids.some((id) => c.players.has(id));
    return now.filter((id) => c.players.has(id)).length * 2 >= Math.min(now.length, before.length);
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as { current?: unknown; players?: unknown };
      const oldest = this.now() - KEEP_MS;
      for (const [id, list] of Object.entries((raw.players ?? {}) as Record<string, unknown>)) {
        if (!STEAM64_RE.test(id) || !Array.isArray(list)) continue;
        const times = list.filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t >= oldest);
        if (times.length) this.times.set(id, times);
      }
      const c = raw.current as { map?: unknown; at?: unknown } | null | undefined;
      if (c && typeof c.at === "number") {
        const at = c.at;
        this.current = { map: typeof c.map === "string" ? c.map : null, at, players: new Set([...this.times].filter(([, t]) => t.includes(at)).map(([id]) => id)) };
      }
    } catch (e) {
      // A year of matches is worth a look by hand: the file is kept aside rather than written over.
      warn("encounters", "can't read the file, starting a new one:", e instanceof Error ? e.message : e);
      try { copyFileSync(this.file, this.file.replace(/(\.json)?$/, `.broken-${this.now()}.json`)); } catch { /* nothing to keep */ }
    }
  }

  private save(): void {
    const players: Record<string, number[]> = {};
    for (const [id, times] of this.times) if (times.length) players[id] = times;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      const current = this.current && { map: this.current.map, at: this.current.at };
      writeFileSync(tmp, JSON.stringify({ version: VERSION, current, players }), { encoding: "utf8", mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) {
      warn("encounters", "not saved:", e instanceof Error ? e.message : e);
    }
  }
}

/** The modes a meeting counts in: the ones with a lobby of their own for the whole match. Wingman is left out by choice. */
export function isCounted(mode: string | null): boolean {
  return mode === "competitive" || mode === "premier";
}
