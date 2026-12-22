// The last Premier and Competitive matches: who was in them and with what numbers, kept in history.json in the app's data folder,
// only on this PC. A match's scoreboard comes from Leetify some time after its end (scoreboard.ts), and its players are looked up
// again when the match is opened on the page, so it can say what changed.

import { mkdirSync, readFileSync, existsSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { verdictOf } from "../shared/verdict";
import type { LobbyRow, MatchState, PastMatch, PastMatchSummary, PastMatchView, Scoreboard } from "../shared/types";
import { fillGaps } from "./csst";
import { isCounted } from "./encounters";
import type { LobbyAnswer } from "./lobby";
import { logLine, warn } from "./logger";

const KEEP = 20;
const VERSION = 1;
const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** A player's numbers are worth asking for again after this long. */
const FRESH_MS = 6 * HOUR;
/** After a lookup that found nothing. */
const RETRY_MS = 10 * MINUTE;
/** The same players on the same map within this long: the match went on after a restart or a reconnect. */
const SAME_MATCH_MS = 2 * HOUR;
/** Leetify is asked for a scoreboard by itself this long after the match; later only when the match is opened. */
const BOARD_WAIT_MS = 24 * HOUR;
const FIRST_BOARD_MS = 3 * MINUTE;
/** The page asks for an open match every few seconds: silent this long, it is closed. */
const OPEN_MS = 20_000;
/** Players looked up at once: few, so a match that begins doesn't wait long. */
const BATCH = 2;
const SAVE_MS = 5000;
const STEAM64_RE = /^\d{17}$/;

export interface HistoryDeps {
  file: string;
  lookup: (steamIds: string[]) => Promise<LobbyAnswer[]>;
  findBoard: (m: PastMatch) => Promise<Scoreboard | "none" | "key">;
  /** A match is on: its players go first. */
  busy: () => boolean;
  onChange: () => void;
  now?: () => number;
}

/** Friends go from one match to the next together: only strangers tell matches apart. */
const strangers = (m: PastMatch): string[] => m.then.flatMap((r) => (r.steamId && !r.isLocal && r.steamId !== m.localSteamId && !r.via && !r.friend ? [r.steamId] : []));
/** Everything the sites have on the player was there. */
const complete = (r: LobbyRow | undefined): boolean => r?.status === "ok" && !!r.csst && !!r.csrep;

export class MatchHistory {
  /** Newest first; the match going on is among them. */
  private matches: PastMatch[] = [];
  private current: PastMatch | null = null;
  summaries: PastMatchSummary[] = [];
  /** By match: when Leetify is asked for the scoreboard next, how often it was, and whether it wanted a key. Not kept. */
  private readonly boards = new Map<string, { next: number; last: number; tries: number; key: boolean }>();
  /** By match and player: a lookup that found nothing is tried again after this time. */
  private readonly failed = new Map<string, number>();
  private readonly opened = new Map<string, number>();
  private findingBoard = false;
  private checking: string | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private saved = "";

  constructor(private readonly deps: HistoryDeps) {
    this.load();
    this.saved = JSON.stringify(this.matches);
    this.summarize();
  }

  private get now(): number {
    return (this.deps.now ?? Date.now)();
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), MINUTE);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.save();
  }

  /** Another match began, or the last one is over. */
  next(): void {
    if (!this.current) return;
    this.current = null;
    this.summarize();
    this.save();
  }

  /** The match going on, as it is shown now. Called on every change of the app's state. */
  record(m: MatchState, rows: LobbyRow[]): void {
    if (!isCounted(m.mode) || !rows.some((r) => r.steamId && !r.isLocal && r.steamId !== m.localSteamId && !r.via)) return;
    const at = this.now;
    if (!this.current) {
      this.current = { id: String(at), map: m.map, mode: m.mode, at, seenAt: at, localSteamId: m.localSteamId, then: [], now: {}, board: null };
      this.matches.unshift(this.current);
    }
    const c = this.current, before = new Map(c.then.map((r) => [r.steamId, r]));
    c.map = m.map ?? c.map;
    c.seenAt = at;
    c.localSteamId = m.localSteamId ?? c.localSteamId;
    // A player whose numbers are being asked for again keeps the ones they had.
    const there = new Set(rows.map((r) => r.steamId));
    c.then = [...rows.map((r) => (r.status !== "ok" && before.get(r.steamId)?.status === "ok" ? before.get(r.steamId)! : r)), ...c.then.filter((r) => this.left(r, there))];
    this.joinPrevious(c);
    this.matches.length = Math.min(this.matches.length, KEEP + 1); // twenty besides the one going on
    this.saveSoon();
  }

  /** They were in the match and no longer are. A guess that is gone was wrong. */
  private left(r: LobbyRow, there: ReadonlySet<string | null>): boolean {
    return !!r.steamId && !r.via && !there.has(r.steamId);
  }

  /** The match before this one was this one: the app was restarted, or the person reconnected. */
  private joinPrevious(c: PastMatch): void {
    const prev = this.matches[1];
    if (!prev || prev.board || !prev.map || prev.map !== c.map || c.at - prev.at > SAME_MATCH_MS) return;
    const was = new Set(strangers(prev)), is = strangers(c), same = is.filter((id) => was.has(id)).length;
    if (!same || same * 2 < Math.max(was.size, is.length)) return;
    const there = new Set(c.then.map((r) => r.steamId));
    c.then.push(...prev.then.filter((r) => this.left(r, there)));
    c.id = prev.id;
    c.at = prev.at;
    this.matches.splice(1, 1);
    this.summarize();
  }

  /** A match for the page, which asks again every few seconds while it is open: that keeps its lookups going. */
  open(id: string): PastMatchView | null {
    const m = this.matches.find((x) => x.id === id);
    if (!m) return null;
    this.opened.set(id, this.now);
    if (m !== this.current) {
      const b = this.boards.get(id);
      if (!m.board && (!b || this.now - b.last > 2 * MINUTE)) void this.askBoard(m);
      void this.check(m);
    }
    const key = this.boards.get(id)?.key;
    return { ...m, checking: this.checking === id, boardMissing: m.board ? null : key ? "key" : this.now - m.seenAt < BOARD_WAIT_MS ? "soon" : "never" };
  }

  /** Asks Leetify for the scoreboards that are due. */
  async tick(): Promise<void> {
    const now = this.now;
    for (const m of this.matches) {
      if (m === this.current || m.board || now - m.seenAt > BOARD_WAIT_MS) continue;
      if (now >= (this.boards.get(m.id)?.next ?? m.seenAt + FIRST_BOARD_MS)) await this.askBoard(m);
    }
  }

  private async askBoard(m: PastMatch): Promise<void> {
    if (this.findingBoard) return;
    this.findingBoard = true;
    const tries = (this.boards.get(m.id)?.tries ?? 0) + 1;
    const wait = Math.min(HOUR, FIRST_BOARD_MS * 2 ** (tries - 1));
    const state = { next: this.now + wait, last: this.now, tries, key: false };
    this.boards.set(m.id, state);
    try {
      const found = await this.deps.findBoard(m);
      state.key = found === "key";
      logLine(`history: scoreboard ${typeof found === "string" ? found : `found, ${found.lines.length} players`} (try ${tries})`);
      if (typeof found === "string") return;
      m.board = found;
      this.changed();
    } catch (e) {
      warn("history", "no scoreboard:", e instanceof Error ? e.message : e);
    } finally {
      this.findingBoard = false;
    }
  }

  /** Who is due: never looked up properly, or long ago. */
  private due(m: PastMatch): string[] {
    const now = this.now, then = new Map(m.then.map((r) => [r.steamId, r]));
    const ids = new Set([...m.then.flatMap((r) => (r.steamId ? [r.steamId] : [])), ...(m.board?.lines.map((l) => l.steamId) ?? [])]);
    return [...ids].filter((id) => STEAM64_RE.test(id) && now >= Math.max(this.failed.get(`${m.id} ${id}`) ?? 0,
      m.now[id]?.due ?? (complete(then.get(id)) ? m.seenAt + FRESH_MS : 0)));
  }

  private async check(m: PastMatch): Promise<void> {
    if (this.checking) return;
    try {
      while (!this.deps.busy() && this.now - (this.opened.get(m.id) ?? 0) < OPEN_MS) {
        const ids = this.due(m).slice(0, BATCH);
        if (!ids.length) break;
        this.checking = m.id;
        for (const id of ids) this.failed.set(`${m.id} ${id}`, this.now + RETRY_MS);
        for (const a of await this.deps.lookup(ids)) this.found(m, a);
        this.changed();
      }
    } catch (e) {
      warn("history", "players not checked again:", e instanceof Error ? e.message : e);
    } finally {
      this.checking = null;
    }
  }

  private found(m: PastMatch, a: LobbyAnswer): void {
    const id = a.steamId;
    const then = m.then.find((r) => r.steamId === a.steamId), last = (id ? m.now[id]?.row : null) ?? then;
    if (!id || (!a.csst && !a.csrep && !a.detail)) return; // nothing new: it is asked again later
    const base = then ?? { slot: 0, name: m.board?.lines.find((l) => l.steamId === a.steamId)?.name || a.name || id, steamId: id, side: null, isLocal: a.steamId === m.localSteamId, groupId: null, groupName: null };
    this.failed.delete(`${m.id} ${id}`);
    const now = this.now;
    m.now[id] = {
      at: now, due: now + (a.transient ? a.retryAfterMs ?? RETRY_MS : a.recheckAfterMs ?? FRESH_MS),
      row: {
        ...base, status: "ok", classification: a.classification, totalMatches: a.totalMatches, note: a.note ?? null,
        // A site that didn't answer this time takes nothing away.
        detail: a.detail ?? last?.detail ?? null, reputation: a.reputation ?? last?.reputation ?? null, csrep: a.csrep ?? last?.csrep ?? null, csst: a.csst && last?.csst ? fillGaps({ summary: a.csst, leetify: null }, { summary: last.csst, leetify: null }).summary : a.csst ?? last?.csst ?? null,
      },
    };
  }

  private changed(): void {
    this.summarize();
    this.save();
    this.deps.onChange();
  }

  private summarize(): void {
    this.summaries = this.matches.filter((m) => m !== this.current).slice(0, KEEP).map((m) => {
      const local = m.localSteamId ?? m.then.find((r) => r.isLocal)?.steamId;
      const ours = m.board?.lines.find((l) => l.steamId === local)?.team;
      const theirs = ours === undefined ? undefined : m.board!.lines.find((l) => l.team !== ours)?.team;
      const s = m.board?.scores, onBoard = m.board && new Set(m.board.lines.map((l) => l.steamId));
      const rows = new Map<string, LobbyRow>();
      for (const r of [...m.then, ...Object.values(m.now).map((n) => n.row)]) if (r.steamId && !r.isLocal && r.steamId !== local && (!onBoard || onBoard.has(r.steamId))) rows.set(r.steamId, r);
      const worth = [...rows.values()].filter((r) => r.status === "ok" && ["HIGH", "VERY_HIGH"].includes(verdictOf(r, m.now[r.steamId!]?.at ?? m.seenAt).classification)).length;
      return { id: m.id, map: m.map, at: m.at, worth, score: s && ours !== undefined && theirs !== undefined && s[ours] !== undefined && s[theirs] !== undefined ? [s[ours], s[theirs]] : null };
    });
  }

  private load(): void {
    if (!existsSync(this.deps.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.deps.file, "utf8")) as { matches?: unknown };
      if (!Array.isArray(raw.matches)) return;
      this.matches = (raw.matches as PastMatch[]).filter((m) => m && /^\d{1,16}$/.test(m.id) && Number.isFinite(m.at) && Number.isFinite(m.seenAt) && Array.isArray(m.then) && m.now && typeof m.now === "object").slice(0, KEEP);
    } catch (e) {
      warn("history", "can't read the file, starting a new one:", e instanceof Error ? e.message : e);
    }
  }

  private saveSoon(): void {
    this.saveTimer ??= setTimeout(() => this.save(), SAVE_MS);
    this.saveTimer.unref?.();
  }

  private save(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    // The time the match was last seen changes all the time, and alone isn't worth writing the file for while it goes on.
    const what = JSON.stringify(this.matches.map((m) => (m === this.current ? { ...m, seenAt: 0 } : m)));
    if (what === this.saved) return;
    try {
      mkdirSync(dirname(this.deps.file), { recursive: true });
      const tmp = `${this.deps.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: VERSION, matches: this.matches }), { encoding: "utf8", mode: 0o600 });
      renameSync(tmp, this.deps.file);
      this.saved = what;
    } catch (e) {
      warn("history", "not saved:", e instanceof Error ? e.message : e);
    }
  }
}
