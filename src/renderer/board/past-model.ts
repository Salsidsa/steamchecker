// What the page shows of a finished match, worked out from the history's record (main/history.ts): two teams as on the game's
// scoreboard when Leetify has the match, one list when it hasn't, and what changed about the players since. Pure, like model.ts.

import { verdictOf } from "../../shared/verdict";
import type { AppState, LobbyRow, PastMatchView, ScoreLine } from "../../shared/types";
import { LABELS, mapName, modeName } from "../brand";
import { num, playerOf, type Player } from "./model";

export interface Cell {
  label: string;
  text: string;
  /** What it was in the match, when that was something else. */
  was: string | null;
  marked: boolean;
}

export interface PastPlayer {
  p: Player;
  /** This match's numbers, in the order of GAME; null when the player isn't on the scoreboard. */
  game: string[] | null;
  /** The player's usual numbers now, in the order of USUAL. */
  usual: Cell[];
  score: { text: string; was: string | null };
}

export interface PastTeam {
  name: string;
  score: number | null;
  won: boolean;
  players: PastPlayer[];
}

export interface PastBoard {
  map: string;
  mode: string;
  when: string;
  score: string;
  /** There is a scoreboard. */
  full: boolean;
  teams: PastTeam[];
  /** What is still on its way, or why it won't come. */
  note: string;
}

export const GAME = ["У/С/П", "ADR", "HS", "Preaim", "TTD"];
export const USUAL = ["Доверие", "Aim", "Preaim", "TTD"];

const time = (d: Date) => d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

/** "сегодня, 21:40", "вчера, 21:40", "18 дек., 21:40". */
export function whenText(at: number, now = Date.now()): string {
  const d = new Date(at), midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const yesterday = new Date(midnight);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = at >= midnight.getTime() ? "сегодня" : at >= yesterday.getTime() ? "вчера" : d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  return `${day}, ${time(d)}`;
}

/** By today's rule at the time the numbers are of, so the two scores compare. */
const judged = (r: LobbyRow, at: number): LobbyRow => (r.status === "ok" ? { ...r, classification: verdictOf(r, at).classification } : r);

const gameOf = (l: ScoreLine): string[] => [
  `${l.kills ?? "–"}/${l.deaths ?? "–"}/${l.assists ?? "–"}`, num(l.adr), num(l.hs, 0, "%"), num(l.preaim, 1, "°"), num(l.ttd),
];

const bare = (text: string | null): string => (text ?? "–").replace(" мс", "");
const BLANK = { side: null, classification: null, totalMatches: 0, status: "error", detail: null, reputation: null, note: null, groupId: null, groupName: null } as const;

export function pastOf(m: PastMatchView, s: AppState, now = Date.now()): PastBoard {
  const then = new Map(m.then.flatMap((r) => (r.steamId ? [[r.steamId, r] as const] : [])));
  const local = m.localSteamId ?? m.then.find((r) => r.isLocal)?.steamId ?? null;
  // Nothing here is on its way from CSRep: what a player has is what there is.
  const quiet: AppState = { ...s, csrep: { ...s.csrep, busy: false } };
  const latest = (id: string, i: number, name: string): LobbyRow => m.now[id]?.row ?? then.get(id) ?? { ...BLANK, slot: i, name, steamId: id, isLocal: id === local };
  const everybody = [...new Set([...then.keys(), ...(m.board?.lines.map((l) => l.steamId) ?? [])])]
    .map((id, i) => latest(id, i, m.board?.lines.find((l) => l.steamId === id)?.name || id));
  const parties = [...new Set(everybody.map((r) => r.groupId))].filter((g) => g !== null && everybody.filter((r) => r.groupId === g).length > 1);

  const playerFor = (r: LobbyRow, line: ScoreLine | undefined): PastPlayer => {
    const id = r.steamId!, party = parties.indexOf(r.groupId), old = then.get(id), at = m.now[id]?.at ?? m.seenAt;
    const settled = (x: LobbyRow): LobbyRow => (x.status === "loading" ? { ...x, status: "error" } : x);
    const p = playerOf(judged(settled(r), at), quiet, at, party < 0 ? null : party + 1, party < 0 ? [] : everybody.filter((o) => o !== r && o.groupId === r.groupId));
    const before = old && m.now[id] ? playerOf(judged(settled(old), m.seenAt), quiet, m.seenAt, null, []) : null;
    const changed = (a: string | undefined, b: string): string | null => (a && a !== "–" && b !== "–" && a !== b ? a : null);
    const score = p.score === null ? "–" : String(p.score), was = before && before.score !== null ? changed(String(before.score), score) : null;
    if (was && before) p.facts.unshift(`В том матче: ${before.show in LABELS ? `${LABELS[before.show as keyof typeof LABELS].toLowerCase()}, ` : ""}${was} из 100`);
    return {
      p, game: line ? gameOf(line) : null, score: { text: score, was },
      usual: p.stats.filter((x) => USUAL.includes(x.label)).map((x) => {
        const text = bare(x.text);
        return { label: x.label, text, was: changed(before ? bare(before.stats.find((y) => y.label === x.label)?.text ?? null) : undefined, text), marked: x.marked };
      }),
    };
  };
  const worst = (a: PastPlayer, b: PastPlayer) => (b.p.score ?? -1) - (a.p.score ?? -1);

  const teams: PastTeam[] = [];
  let score = "";
  if (m.board) {
    const b = m.board, ours = b.lines.find((l) => l.steamId === local)?.team;
    const numbers = [...new Set(b.lines.map((l) => l.team))].sort((x, y) => Number(y === ours) - Number(x === ours) || x - y);
    const best = Math.max(...numbers.map((n) => b.scores[n] ?? 0));
    numbers.forEach((n, i) => {
      const lines = b.lines.filter((l) => l.team === n).sort((x, y) => (y.kills ?? 0) - (x.kills ?? 0) || (y.adr ?? 0) - (x.adr ?? 0));
      teams.push({
        name: ours === undefined ? `команда ${i + 1}` : n === ours ? "ваша команда" : "соперники", score: b.scores[n] ?? null,
        won: b.scores[n] === best && numbers.some((o) => (b.scores[o] ?? 0) < best),
        players: lines.map((l) => playerFor(everybody.find((r) => r.steamId === l.steamId)!, l)),
      });
    });
    score = numbers.length === 2 && numbers.every((n) => b.scores[n] !== undefined) ? numbers.map((n) => b.scores[n]).join(":") : "";
    // Found by an old Steam page or added by hand, and not on the scoreboard: they weren't in it.
    const rest = everybody.filter((r) => !r.via && !b.lines.some((l) => l.steamId === r.steamId));
    if (rest.length) teams.push({ name: "нет в таблице", score: null, won: false, players: rest.map((r) => playerFor(r, undefined)).sort(worst) });
  } else teams.push({ name: "игроки", score: null, won: false, players: everybody.map((r) => playerFor(r, undefined)).sort(worst) });

  const board = m.boardMissing === "soon" ? "Таблица счёта появится, когда матч разберёт Leetify"
    : m.boardMissing === "key" ? "Для таблицы счёта нужен ключ Leetify" : m.boardMissing === "never" ? "На Leetify этого матча нет, таблицы счёта не будет" : "";
  return {
    map: mapName(m.map) ?? "Матч", mode: modeName(m.mode) ?? "", when: whenText(m.at, now), score, full: m.board !== null, teams,
    note: m.checking ? "Проверяем игроков заново" : board,
  };
}
