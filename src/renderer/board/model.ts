// What the player list shows, in the app's window and on the Steam-overlay page alike, worked out from the app's state: pure, so
// it is tested without a page (test/board-model.test.ts). Board.tsx only lays it out.

import { agoDays } from "../../shared/ago";
import { plural } from "../../shared/plural";
import { aimNumbers, faceitDays, TRUST_LOW, verdictOf, type VerdictStep } from "../../shared/verdict";
import type { AppState, LobbyRow } from "../../shared/types";
import { LABELS, mapName, modeName } from "../brand";
import { metText } from "../parts";
import { anomalyImpact, anomalyName, grouped, notableAnomalies } from "../site-facts";

/** How a row looks: the class, or why there is none. */
export type Show = "VERY_HIGH" | "HIGH" | "ELEVATED" | "NORMAL" | "NONE" | "LOADING" | "UNKNOWN";

export interface Stat {
  label: string;
  /** null while it is on its way; "–" when there is none. */
  text: string | null;
  /** The same in fewer letters, for a list without the room. */
  short?: string;
  /** It counted against the player. */
  marked: boolean;
}

/** A number on its scale, worse on the left: where it is and where most pros are, in percent of the line. */
export interface Scale {
  label: string;
  text: string;
  at: number | null;
  zone: [number, number];
  marked: boolean;
}

export interface Player {
  id: string;
  name: string;
  /** "вы", "друг", and "пати" for who plays with friends in this match (`mates`). */
  tags: string[];
  /** Who else is in their party. */
  mates: { id: string; name: string }[];
  show: Show;
  /** The class in a word. */
  word: string;
  /** The points behind the class; null when there is no class. */
  score: number | null;
  /** One thing worth knowing next to it. */
  note: string;
  stats: Stat[];
  /** CSRep's trust and its three parts. */
  parts: { label: string; value: number | null; low: boolean }[];
  scales: Scale[];
  kd: string;
  steps: VerdictStep[];
  /** What else is known; none of it changes the class. */
  facts: string[];
  links: [string, string][];
}

export interface Board {
  map: string;
  mode: string;
  /** "9/10" when Steam left players out, else how many there are. */
  count: string;
  sum: string;
  hint: string;
  /** What to say instead of an empty list. */
  empty: string;
  players: Player[];
}

const ORDER: Record<Show, number> = { VERY_HIGH: 0, HIGH: 1, ELEVATED: 2, NORMAL: 3, NONE: 4, LOADING: 5, UNKNOWN: 6 };
/** Where the middle 80% of 623 professionals are (docs/pro-metrics). */
const PRO = { aim: [83, 97.3], preaim: [10.7, 7.3], ttd: [534, 418] } as const;
/** The ends of each scale: an ordinary number on the left, one hardly anybody has on the right. */
const ENDS = { aim: [20, 102], preaim: [12.5, 5], ttd: [720, 340] } as const;

export const num = (v: number | null | undefined, digits = 0, unit = ""): string => (v == null ? "–" : `${v.toFixed(digits).replace(".", ",")}${unit}`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** csst.at's, like the date of the last match; Leetify's own can be of an older one. */
const faceitElo = (r: LobbyRow): number | null => r.csst?.faceitElo ?? r.detail?.metrics?.faceitElo ?? null;

/** The rating and the last FACEIT match: "2000/3 дня назад", in short "2000/3 дн". */
function faceitText(days: number | null | undefined, elo: number | null): { text: string; short?: string } {
  if (days == null) return { text: elo ? String(elo) : days === null ? "нет" : "–" };
  const years = Math.floor(days / 365), rating = elo ? `${elo}/` : "";
  const ago = days === 0 ? "сегодня" : days < 60 ? `${days} дн` : days < 365 ? `${Math.round(days / 30)} мес` : `${years} ${plural(years, ["год", "года", "лет"])}`;
  return { text: rating + agoDays(days), short: rating + ago };
}

function showOf(r: LobbyRow): Show {
  if (r.status === "loading") return "LOADING";
  if (r.status !== "ok" || !r.classification || r.classification === "INSUFFICIENT_DATA") return "NONE";
  return r.classification;
}

function wordOf(r: LobbyRow, show: Show): string {
  if (show === "LOADING") return "Загружается";
  if (show !== "NONE" && show !== "UNKNOWN") return LABELS[show];
  return r.status === "no-steam-id" ? "Нет Steam ID" : r.status === "skipped" ? "Не проверен" : r.status === "error" ? "Нет ответа" : "Мало данных";
}

function ranksAndHours(r: LobbyRow): string {
  const m = r.detail?.metrics, premier = m?.premier ?? r.csst?.premier, level = r.csst?.faceitLevel ?? m?.faceit, elo = faceitElo(r);
  return [
    premier ? `Premier ${grouped(premier)}` : "",
    level ? `FACEIT ${Math.floor(level)}${elo ? ` (${grouped(elo)})` : ""}` : "",
    r.csrep?.cs2Hours ? `${grouped(r.csrep.cs2Hours)} ч в CS2` : "",
  ].filter(Boolean).join(", ");
}

/** Why a checked player has no CSRep data, when it is known. */
function noCsrep(s: AppState): string {
  if (!s.csrep.enabled) return "CSRep выключен в настройках";
  if (s.sitesNeedingCheck.includes("csrep.gg")) return "CSRep ждёт проверку Cloudflare";
  return s.csrep.busy ? "CSRep в очереди: сайт отдаёт не всех сразу" : "";
}

export const PARTY = "пати";

/** Who else of these is in the player's party. */
export const matesOf = (r: LobbyRow, rows: LobbyRow[]): LobbyRow[] => (r.groupId === null ? [] : rows.filter((m) => m !== r && m.groupId === r.groupId));

/** The line that joins a party down the left edge of the list: which piece of it each row between its first and last player draws. */
export function linksOf(players: Player[], id: string | null): Record<string, "top" | "mid" | "end" | "pass"> {
  const p = players.find((x) => x.id === id);
  if (!p?.mates.length) return {};
  const party = new Set([p.id, ...p.mates.map((m) => m.id)]), at = players.flatMap((x, i) => (party.has(x.id) ? [i] : []));
  const first = at[0], last = at[at.length - 1];
  if (first === last) return {};
  return Object.fromEntries(players.slice(first, last + 1).map((x, i) => [x.id, i === 0 ? "top" : first + i === last ? "end" : party.has(x.id) ? "mid" : "pass"]));
}

export const idOf = (r: LobbyRow): string => r.steamId ?? `slot-${r.slot}`;

export function playerOf(r: LobbyRow, s: AppState, now: number, mates: LobbyRow[]): Player {
  const show = showOf(r), waiting = show === "LOADING";
  const v = verdictOf(r, now), n = aimNumbers(r), days = faceitDays(r.csst, now), kd = r.csst?.kd ?? r.csst?.faceitKd;
  const anomalies = notableAnomalies(r.csrep?.anomalies);
  const csrepWaiting = waiting || (!r.csrep && s.csrep.enabled && s.csrep.busy === true);
  const stat = (label: string, text: string, marked = false, wait = waiting): Stat => ({ label, text: wait ? null : text, marked: marked && !wait });
  const faceit = faceitText(days, faceitElo(r));
  const scale = (label: string, key: keyof typeof ENDS, value: number | null, text: string, marked: boolean): Scale => {
    const at = (x: number) => Math.max(0, Math.min(100, ((x - ENDS[key][0]) / (ENDS[key][1] - ENDS[key][0])) * 100));
    return { label, text, at: value === null ? null : at(value), zone: [at(PRO[key][0]), at(PRO[key][1])], marked };
  };
  const part = (label: string, value: number | null | undefined) => ({ label, value: value ?? null, low: value != null && value < TRUST_LOW });
  return {
    id: idOf(r), name: r.name, show, word: wordOf(r, show), score: waiting || show === "NONE" ? null : v.score,
    tags: [r.isLocal ? "вы" : r.friend ? "друг" : "", mates.length ? PARTY : ""].filter(Boolean),
    mates: mates.map((m) => ({ id: idOf(m), name: m.name })),
    note: waiting ? "" : v.explained && !v.doubt && !r.csrep?.convicted ? "играл на FACEIT" : anomalies.length ? anomalies.map((a) => anomalyName(a).toLowerCase()).join(", ")
      : r.csrep?.convicted ? "признан читером на CSRep" : v.doubt ? (v.doubt === "trust" ? "CSRep не доверяет" : "низкая статистика CSRep") : v.marks.faceit ? (days === null ? "не играет на FACEIT" : "давно без FACEIT") : r.met ? metText(r.met, now).split(",")[0] : "",
    stats: [
      stat("Доверие", num(r.csrep?.trustScore), v.marks.trust, csrepWaiting), stat("Aim", num(n.aim), v.marks.aim), stat("Preaim", num(n.preaim, 1, "°"), v.marks.preaim),
      stat("TTD", num(n.ttd, 0, " мс"), v.marks.ttd), stat("K/D", num(kd, 2)), { ...stat("FACEIT", faceit.text, v.marks.faceit), short: waiting ? undefined : faceit.short },
    ],
    parts: [part("Доверие", r.csrep?.trustScore), part("Статистика", r.csrep?.statisticalTrust), part("Флаги", r.csrep?.accountFlagsScore), part("Аномалии", r.csrep?.anomaliesScore)],
    scales: [scale("Aim", "aim", n.aim, num(n.aim), v.marks.aim), scale("Preaim", "preaim", n.preaim, num(n.preaim, 1, "°"), v.marks.preaim), scale("TTD", "ttd", n.ttd, num(n.ttd, 0, " мс"), v.marks.ttd)],
    kd: num(kd, 2),
    steps: r.status === "ok" ? v.steps : [],
    facts: [
      !r.csrep && r.status === "ok" ? noCsrep(s) : "",
      r.via === "profile" ? "Найден по странице Steam, а она отстаёт: может быть не в вашем матче" : "",
      ...anomalies.map((a) => `${anomalyName(a)}, влияние ${anomalyImpact(a)}`),
      r.met ? capital(metText(r.met, now)) : "", ranksAndHours(r),
      ...(r.detail?.bans ?? []).map((b) => `Бан: ${[b.platform, !Number.isNaN(Date.parse(b.bannedSince ?? "")) && `с ${new Date(b.bannedSince!).toLocaleDateString("ru-RU")}`].filter(Boolean).join(", ") || "есть"}`),
      r.csrep?.bansCount ? `Банов по CSRep: ${r.csrep.bansCount}` : "", show === "NONE" ? r.note ?? "" : "",
    ].filter(Boolean),
    links: r.steamId ? [["CSRep", `https://csrep.gg/player/${r.steamId}`], ["csst", `https://csst.at/profile/${r.steamId}`],
      ["Leetify", `https://leetify.com/app/profile/${r.steamId}`], ["Steam", `https://steamcommunity.com/profiles/${r.steamId}`]] : [],
  };
}

const unknown = (i: number): Player =>
  ({ id: `unknown-${i}`, name: "UNKNOWN", tags: [], mates: [], show: "UNKNOWN", word: "Не виден", score: null, note: "", stats: [], parts: [], scales: [], kd: "–", steps: [], facts: [], links: [] });

/** What needs the person first, then what explains the gaps, then how the page works. */
function hintOf(s: AppState): string {
  if (s.game.problem) return s.game.problem;
  if (s.sitesNeedingCheck.length) return `${s.sitesNeedingCheck.join(" и ")}: нужна проверка Cloudflare, кнопка в окне SteamChecker`;
  if (s.leetify.fallback.working === false) return "csst.at не отвечает, пробуем снова";
  if (s.csrep.enabled && s.csrep.busy) return "CSRep отдаёт игроков не всех сразу";
  return "Нажмите на игрока, чтобы открыть досье, или листайте стрелками ↑ ↓";
}

export function boardOf(s: AppState, now = Date.now()): Board {
  const rows = s.lobby.rows, missing = s.match?.missing ?? null;
  const shown = rows.map((r) => ({ r, p: playerOf(r, s, now, matesOf(r, rows)) }));
  shown.sort((a, b) => ORDER[a.p.show] - ORDER[b.p.show] || (b.p.score ?? 0) - (a.p.score ?? 0) || Number(a.r.isLocal) - Number(b.r.isLocal) || (aimNumbers(b.r).aim ?? -1) - (aimNumbers(a.r).aim ?? -1));
  const worth = shown.filter(({ r, p }) => !r.isLocal && (p.show === "VERY_HIGH" || p.show === "HIGH")).length;
  const judged = shown.some(({ p }) => p.show !== "NONE" && p.show !== "LOADING" && p.show !== "UNKNOWN");
  const loading = shown.filter(({ p }) => p.show === "LOADING").length, raised = shown.filter(({ r, p }) => !r.isLocal && p.show === "ELEVATED").length;
  return {
    map: mapName(s.match?.map) ?? (s.match ? "Лобби" : rows.length ? "Проверенные" : "Матча нет"), mode: modeName(s.match?.mode) ?? "",
    count: missing ? `${rows.length}/${missing.of + 1}` : String(rows.length),
    sum: worth ? `Подозрительных: ${worth}` : loading ? `Проверено ${rows.length - loading}/${rows.length}` : raised ? `Повышенных: ${raised}` : rows.length && !judged ? "Данных нет" : rows.length ? "Все играют обычно" : "",
    hint: rows.length || s.game.problem || s.sitesNeedingCheck.length ? hintOf(s) : "Список откроется здесь сам",
    empty: s.game.rosterUnavailable ? "Community-сервер или оффлайн-матч: Steam не сообщает его игроков" : "Игроки появятся здесь, когда загрузится матч",
    players: [...shown.map(({ p }) => p), ...Array.from({ length: missing?.count ?? 0 }, (_, i) => unknown(i))],
  };
}
