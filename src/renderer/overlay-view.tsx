// The in-game overlay: a compact, display-only window over CS2. Mouse and keyboard go straight through to
// the game. Holding TAB (CS2's scoreboard) shows the lobby list next to the scoreboard; F8 pins it, F7 the cards of
// flagged players, F6 steps through every player's card (yours too), one at a time; Shift+F6 steps backward. It shows
// itself in warm-up, hides when the match goes live, and plays a siren when a HIGH or VERY_HIGH player is found.

import { memo, useEffect, useMemo, useRef } from "react";
import { cycleHints } from "../shared/lobby-order";
import { shownView } from "../shared/overlay-keys";
import type { AppState, AxisLevel, LobbyRow } from "../shared/types";
import { ClassBadge, Logo, mapName, SideEmblem, TIER_LABELS, Wordmark } from "./brand";
import { PlayerRanks } from "./ranks";
import { ago, clutchDisplay, cspLevel, flagged, headshotFact, matchesFact, PlayerClass, ratingDisplay, show, sprayAccuracyLevel, spottedAccuracyLevel, ttdLevel, winrateDisplay } from "./parts";
import { playSiren } from "./siren";
import { CsrepSection, CsstSection, SiteChips } from "./sites";
import { groupColor } from "./group-color";
import { useAppState } from "./useAppState";

/**
 * The overlay's panel. `siren` plays the alert (the app's own overlay window does; the Steam-overlay page doesn't, or it
 * would sound twice). `pinned`: the Steam-overlay page, which is always on screen, so its keys only switch views.
 */
export function Overlay({ siren = true, pinned = false }: { siren?: boolean; pinned?: boolean }) {
  const s = useAppState();
  useSiren(siren ? s : null);
  if (!s) return null;
  const o = s.overlay;
  const view = shownView(o);
  const hints = cycleHints(s.lobby.cycle, o.focusSlot); // from the walk the keys make, not from the list on screen
  const overlayStyle = {
    "--ov-opacity": String(o.opacity),
    "--ov-scale": String(o.scale),
  } as React.CSSProperties;
  return (
    <div className="ov" style={overlayStyle}>
      <header className="ov-head">
        <Logo size={18} />
        <strong>{mapName(s.match?.map) ?? "Лобби"}</strong>
        <span className="ov-count">
          {view === "detail" ? "Подозрительные игроки" : view === "player" ? (hints.position !== null ? `Игрок ${hints.position} из ${hints.total}` : "Игроки") : countLine(s)}
        </span>
      </header>
      {s.sitesNeedingCheck.length > 0 && (
        <p className="ov-check">{s.sitesNeedingCheck.join(", ")}: нужна проверка Cloudflare. Нажмите «Пройти проверку» в окне приложения.</p>
      )}
      {view === "detail" ? <Detail s={s} /> : view === "player" ? <PlayerView s={s} /> : <Body s={s} />}
      <footer className="ov-foot">
        <span>
          {pinned
            ? view === "detail"
              ? <><kbd>{o.detailHotkey}</kbd> к списку · <kbd>{o.cycleHotkey}</kbd> игроки</>
              : view === "player"
                ? <><kbd>{o.previousHotkey}</kbd> {STEP_WORDS[hints.previous]} · <kbd>{o.cycleHotkey}</kbd> {STEP_WORDS[hints.next]} · <kbd>{o.hotkey}</kbd> список</>
                : <><kbd>{o.detailHotkey}</kbd> подозрительные · <kbd>{o.cycleHotkey}</kbd> игроки</>
            : !o.visible
            ? <>отпустите <kbd>TAB</kbd>, чтобы скрыть · <kbd>{o.hotkey}</kbd> закрепить</>
            : view === "detail"
              ? <><kbd>{o.detailHotkey}</kbd> скрыть · <kbd>{o.hotkey}</kbd> список · <kbd>{o.cycleHotkey}</kbd> игроки</>
              : view === "player"
                ? <><kbd>{o.previousHotkey}</kbd> {STEP_WORDS[hints.previous]} · <kbd>{o.cycleHotkey}</kbd> {STEP_WORDS[hints.next]} · <kbd>{o.hotkey}</kbd> список</>
                : <><kbd>{o.hotkey}</kbd> скрыть · <kbd>{o.detailHotkey}</kbd> подозрительные · <kbd>{o.cycleHotkey}</kbd> игроки</>}
        </span>
        <Wordmark />
        <span className="ov-credit">Данные: Leetify, CSRep.GG, csst.at</span>
      </footer>
    </div>
  );
}

/** The footer's words for what F6 and Shift+F6 do next (shared/lobby-order.ts cycleHints). */
const STEP_WORDS = { back: "назад", last: "последний", hide: "скрыть", next: "дальше", first: "первый" } as const;

/** The LOW / MEDIUM / HIGH level of a stat, as shown next to it (LOW isn't shown). */
const LEVEL_WORDS: Record<AxisLevel, string> = { LOW: "НИЗК.", MEDIUM: "СРЕД.", HIGH: "ВЫС." };

/** Plays the siren each time the app raises a new alert (a HIGH player found in this match). */
function useSiren(s: AppState | null) {
  const seen = useRef<number | null>(null);
  const seq = s?.alert.seq ?? null;
  const volume = s?.overlay.sirenVolume ?? 0.22;
  useEffect(() => {
    if (seq === null) return;
    if (seen.current !== null && seq > seen.current) playSiren(volume);
    seen.current = seq;
  }, [seq, volume]);
}

/** What the overlay says while there are no players: Steam doesn't list a community server's players, so say so. */
function waitingText(s: AppState): string {
  return s.game.rosterUnavailable
    ? "Community-сервер или оффлайн-матч: Steam не сообщает его игроков. Добавьте игроков в окне приложения."
    : "Игроки появятся здесь, когда загрузится матч.";
}

function Body({ s }: { s: AppState }) {
  const teams = useMemo(() => {
    const ct: LobbyRow[] = [];
    const t: LobbyRow[] = [];
    const other: LobbyRow[] = [];
    for (const r of s.lobby.rows) {
      if (r.side === "CT") ct.push(r);
      else if (r.side === "T") t.push(r);
      else other.push(r);
    }
    return [ct, t, other].filter((l) => l.length > 0);
  }, [s.lobby.rows]);
  if (s.lobby.rows.length === 0) return <p className="ov-msg">{waitingText(s)}</p>;
  return (
    <div className="ov-list">
      {teams.map((list, i) => (
        <div key={i} className="ov-team">{list.map((r) => <Line key={r.slot} r={r} checks={s.sitesNeedingCheck} />)}</div>
      ))}
      {s.lobby.error && <p className="ov-msg ov-error">{s.lobby.error}</p>}
      {s.game.problem && <p className="ov-msg ov-note">{s.game.problem}</p>}
      {s.game.hint && <p className="ov-msg ov-note">{s.game.hint}</p>}
    </div>
  );
}

/** One player: name, ranks and class on the first line; what CSRep.GG and csst.at say on the second. */
const Line = memo(function Line({ r, checks }: { r: LobbyRow; checks: string[] }) {
  const groupStyle = r.groupId ? { borderLeftColor: groupColor(r.groupId) } : undefined;
  return (
    <div className={`ov-player${r.isLocal ? " is-local" : ""}`} style={groupStyle}>
      <div className="ov-row">
        <SideEmblem side={r.side} size={14} />
        <span className="ov-name">{r.name}</span>
        <PlayerRanks m={r.detail?.metrics} faceit={r.faceit} csst={r.csst} compact />
        {r.groupName && <span className="ov-group-badge" title={`${r.groupName} в этом лобби`}>{r.groupName}</span>}
        {r.via === "profile" && <span className="ov-group-badge" title="Найден по странице профиля Steam, которая может отставать на десять минут: этот друг может быть не в вашем матче">возможно</span>}
        {r.via === "manual" && <span className="ov-group-badge" title="Добавлен вручную">вручную</span>}
        <span className="row-spacer" />
        <PlayerClass r={r} compact />
      </div>
      <SiteChips r={r} sitesNeedingCheck={checks} />
    </div>
  );
});

// ------------------------------------------------------------------ F7 and F6: player cards

/** F7: the flagged players. */
function Detail({ s }: { s: AppState }) {
  const list = flagged(s.lobby.rows);
  if (list.length === 0)
    return <p className="ov-msg">{s.lobby.rows.length ? "В этом матче нет подозрительных игроков." : waitingText(s)}</p>;
  return (
    <div className="ov-cards">
      {list.slice(0, 2).map((r) => <Card key={r.slot} r={r} compact />)}
      {list.length > 2 && <p className="ov-msg">и ещё {list.length - 2}</p>}
    </div>
  );
}

/** F6: one player at a time, flagged or not. */
function PlayerView({ s }: { s: AppState }) {
  const { cycle, rows } = s.lobby;
  if (cycle.length === 0) return <p className="ov-msg">{waitingText(s)}</p>;
  const slot = s.overlay.focusSlot;
  const r = slot !== null && cycle.includes(slot) ? rows.find((p) => p.slot === slot) : undefined;
  return r ? <div className="ov-cards"><Card r={r} /></div> : <p className="ov-msg">Нажмите клавишу ещё раз, чтобы начать с первого игрока.</p>;
}

/** Why a player has no numbers. */
function missingText(r: LobbyRow): string {
  if (r.status === "no-steam-id") return "Игра не сообщила Steam ID этого игрока.";
  if (r.status === "skipped") return r.note ?? "Не проверен.";
  if (r.status === "loading") return "Ищем этого игрока…";
  return r.note ?? (r.status === "error" ? "Ответа пока нет, пробуем снова." : "Недостаточно данных Leetify.");
}

/** One line of the facts: a label, a value, and for the three performance signals a colour-coded level. */
function Fact({ label, value, level, muted }: { label: string; value: string; level?: AxisLevel; muted?: boolean }) {
  // Don't show the "Low" tier label; only show for Medium and above.
  const showLevel = level && level !== "LOW";
  return (
    <>
      <dt>{label}</dt>
      <dd className={muted ? "muted" : undefined}>
        {value}{showLevel && <> <span className={`lvl lvl-${level!.toLowerCase()}`}>{LEVEL_WORDS[level!]}</span></>}
      </dd>
    </>
  );
}

/**
 * A player's card. The Leetify numbers are shown as the API sends them, under Leetify's own names; the two scores
 * at the top, the match summary (average, strong matches, latest) and the LOW / MEDIUM / HIGH levels are this app's.
 * The match rows appear when the profile is public; without them the card is built from the aggregates alone.
 * `compact` shows fewer rows (the F7 view can show two cards at once).
 */
function Card({ r, compact }: { r: LobbyRow; compact?: boolean }) {
  const d = r.detail, m = d?.metrics ?? null, matches = d?.matches ?? null, hs = m ? headshotFact(m) : null;
  const rep = r.reputation && r.reputation.score !== null ? r.reputation : null;
  return (
    <section className={`ov-card${r.classification ? ` tone-${r.classification.toLowerCase()}` : ""}`}>
      <div className="ov-card-head">
        <span className="ov-name">{r.name}{r.isLocal && <span className="you"> (вы)</span>}</span>
        <PlayerRanks m={m} faceit={r.faceit} csst={r.csst} compact />
        <span className="row-spacer" />
        {r.classification && r.classification !== "INSUFFICIENT_DATA" && <ClassBadge value={r.classification} compact />}
      </div>
      {!d && !rep && !r.csrep && !r.csst && <p className="ov-card-note">{missingText(r)}</p>}
      {(rep || d) && (
        <dl className="ov-scores">
          {rep && (
            <>
              <dt title={`Насколько правдоподобна статистика для ранга игрока (100 — ничего необычного). Уверенность ${Math.round(rep.confidence * 100)}%. Это статистика, а не вероятность читов.`}>Репутация</dt>
              <dd>
                <b>{rep.score}</b> / 100 <span className="muted">{TIER_LABELS[rep.tier]}{rep.confidence < 0.5 ? " · мало данных" : ""}</span>
              </dd>
            </>
          )}
          {d && (
            <>
              <dt title="Где игрока ставят рейтинг Leetify, aim и clutch: 50 — медианный игрок, 100 — лучший. Это про уровень игры, а не про читы.">Уровень</dt>
              <dd><b>{d.score}</b> / 100</dd>
            </>
          )}
        </dl>
      )}
      {rep && rep.reasons.length > 0 && (
        <ul className="ov-reasons">{rep.reasons.slice(0, compact ? 2 : 3).map((t, i) => <li key={i}>{t}</li>)}</ul>
      )}
      {d && m && (
        <dl className="ov-facts">
          {matches && (
            <>
              <Fact label="Средний рейтинг за матч" value={show(matches.avgRating, 1)} />
              <Fact label="Сильные матчи (рейтинг 3.0+)" value={`${Math.round(matches.strongShare * 100)}%`} />
            </>
          )}
          <Fact label="Рейтинг Leetify" value={ratingDisplay(m.leetify)} level={d.levels.rating} />
          <Fact label="Aim" value={show(m.aim)} level={d.levels.aim} />
          <Fact label="Clutch" value={clutchDisplay(m.clutch)} level={d.levels.clutch} />
          {!compact && <><Fact label="Позиционка" value={show(m.positioning)} /><Fact label="Гранаты" value={show(m.utility)} /></>}
          {hs && <Fact label={hs.label} value={hs.value} level={hs.level as any} />}
          <Fact label="Точность спрея" value={show(m.sprayAccuracy, 1, "%")} level={sprayAccuracyLevel(m.sprayAccuracy) as any} />
          <Fact label="Точность по видимым" value={show(m.spottedAccuracy, 1, "%")} level={spottedAccuracyLevel(m.spottedAccuracy) as any} />
          <Fact label="Время до урона" value={show(m.reactionMs, 0, " мс")} level={ttdLevel(m.reactionMs) as any} />
          <Fact label="Префайр (preaim)" value={show(m.preaim, 1, "°")} level={cspLevel(m.preaim) as any} />
          {!compact && <Fact label={matchesFact(d).label} value={matchesFact(d).value} />}
        </dl>
      )}
      {m && matches && matches.recent.length > 0 && (
        <>
          <div className="ov-sub">Последние матчи <span className="ov-winrate">ВИНРЕЙТ {winrateDisplay(m.winrate)}</span></div>
          <div className="ov-recent">
            {matches.recent.slice(0, compact ? 2 : 5).map((x, i) => (
              <div key={i} className="ov-recent-row">
                <span>{mapName(x.map) ?? "Неизвестная карта"}</span>
                <span>{show(x.rating, 1)}</span>
                <span className="muted">{ago(x.playedAt)}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {r.csrep && (
        <>
          <div className="ov-sub-site">CSRep.GG</div>
          <CsrepSection c={r.csrep} />
        </>
      )}
      {r.csst && !compact && (
        <>
          <div className="ov-sub-site">csst.at</div>
          <CsstSection c={r.csst} />
        </>
      )}
    </section>
  );
}

function countLine(s: AppState): string {
  const known = s.lobby.rows.filter((r) => r.status === "ok" && r.classification && r.classification !== "INSUFFICIENT_DATA").length;
  return s.lobby.rows.length ? `известно ${known} из ${s.lobby.rows.length}` : "";
}

