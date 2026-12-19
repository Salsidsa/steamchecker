// Every number the app has of a player, by the site it came from. The dossier says what matters; this is for the rest.

import { useEffect, useRef, type ReactNode } from "react";
import type { AxisLevel, LobbyRow } from "../../shared/types";
import { DISCLAIMER, mapName, TIER_LABELS } from "../brand";
import { useCopy } from "../copy-text";
import {
  ago, clutchDisplay, cspLevel, headshotFact, matchesFact, ratingDisplay, show, spottedAccuracyLevel, sprayAccuracyLevel, ttdLevel, winrateDisplay,
} from "../parts";
import { grouped, hoursText } from "../site-facts";

const LEVELS: Record<AxisLevel, string> = { LOW: "", MEDIUM: "средне", HIGH: "сильно" };

/** A number with its name; left out when there is none. */
type Line = [label: string, value: string | null, level?: string];

const some = <T,>(v: T | null | undefined, text: (v: T) => string): string | null => (v == null ? null : text(v));
const date = (iso: string) => new Date(iso).toLocaleDateString("ru-RU");
/** 4.4 as "4,4"; a date keeps its points. */
const comma = (text: string) => text.replace(/^([+-]?\d+)\.(\d+)(?![\d.])/, "$1,$2");
const fixed = (digits: number, unit = "") => (v: number) => `${v.toFixed(digits)}${unit}`;

function Group({ title, lines, children }: { title: string; lines?: Line[]; children?: ReactNode }) {
  const there = (lines ?? []).filter(([, value]) => value !== null && value !== "–");
  if (!there.length && !children) return null;
  return (
    <section>
      <h3>{title}</h3>
      {there.length > 0 && (
        <dl>{there.map(([label, value, level]) => <div key={label}><dt>{label}</dt><dd>{level && LEVELS[level as AxisLevel] && <small>{LEVELS[level as AxisLevel]}</small>}{comma(value!)}</dd></div>)}</dl>
      )}
      {children}
    </section>
  );
}

export function PlayerNumbers({ r, onClose }: { r: LobbyRow; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), { result, copy } = useCopy();
  useEffect(() => dialog.current?.showModal(), []);

  const d = r.detail, m = d?.metrics, matches = d?.matches, c = r.csst, p = r.csrep, hs = m && headshotFact(m), count = d && matchesFact(d);
  const rep = r.reputation?.score != null ? r.reputation : null;
  return (
    <dialog ref={dialog} className="frame" aria-label={`Все цифры: ${r.name}`} onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="in">
        <header><h2>{r.name}</h2><button type="button" className="tab" onClick={() => dialog.current?.close()}>Закрыть</button></header>
        <div className="rule" />
        <div className="groups">
          <Group title="csst.at" lines={c ? [
            ["Premier сейчас", some(c.premier, grouped)], ["Premier, пик", some(c.premierPeak, grouped)],
            ["FACEIT Elo", some(c.faceitElo, (v) => `${grouped(v)}${c.faceitLevel ? ` (уровень ${c.faceitLevel})` : ""}`)],
            ["FACEIT, матчей", some(c.faceitMatches, grouped)], ["FACEIT, винрейт", some(c.faceitWinrate, fixed(1, "%"))],
            ["FACEIT K/D", some(c.faceitKd, fixed(2))], ["FACEIT HS", some(c.faceitHsPct, fixed(0, "%"))], ["FACEIT ADR", some(c.faceitAdr, fixed(1))],
            ["FACEIT, последний матч", some(c.faceitLastMatch, date)], ["Аккаунт Steam создан", some(c.steamCreatedAt, date)],
            ["Уровень XP", some(c.xpLevel, String)], ["Похвалы", some(c.commendations, grouped)], ["Страна", c.country],
          ] : []} />
          <Group title="CSRep" lines={p ? [
            ["Доверие", some(p.trustScore, String)], ["Статистика", some(p.statisticalTrust, String)], ["Флаги аккаунта", some(p.accountFlagsScore, String)],
            ["Аномалии", some(p.anomaliesScore, String)], ["Бонус аккаунта", some(p.accountBonusPct, (v) => `${v >= 0 ? "+" : ""}${v}%`)],
            ["Часы в CS2", some(p.cs2Hours, hoursText)], ["Баны", String(p.bansCount)], ["Флаги", String(p.flagsCount)],
            ["Инвентарь", some(p.inventoryUsd, (v) => `$${grouped(v)}`)], ["HLTV Rating 2.0", some(p.hltvRating, fixed(2))], ["K/D", some(p.kdRatio, fixed(2))],
            ["ADR", some(p.adr, fixed(1))], ["KAST", some(p.kastPct, fixed(1, "%"))], ["Время реакции", some(p.reactionMs, fixed(0, " мс"))],
            ["Preaim", some(p.preaim, fixed(1, "°"))], ["Точность", some(p.aimAccuracy, fixed(1, "%"))], ["Точность в голову", some(p.headAccuracy, fixed(1, "%"))],
            ["Убийства прострелом", some(p.wallbangKillPct, fixed(1, "%"))], ["Убийства через смок", some(p.smokeKillPct, fixed(1, "%"))],
          ] : []} />
          <Group title={d?.source === "csst.at" ? "Leetify (через csst.at)" : "Leetify"} lines={d && m && hs && count ? [
            ["Рейтинг", ratingDisplay(m.leetify), d.levels.rating], ["Aim", show(m.aim), d.levels.aim], ["Clutch", clutchDisplay(m.clutch), d.levels.clutch],
            ["Позиционка", show(m.positioning)], ["Гранаты", show(m.utility)], ["Открытия", show(m.opening)],
            ["Первые дуэли за CT", show(m.ctOpeningDuel, 1, "%")], ["Первые дуэли за T", show(m.tOpeningDuel, 1, "%")], [hs.label, hs.value, hs.level],
            ["Точность спрея", show(m.sprayAccuracy, 1, "%"), sprayAccuracyLevel(m.sprayAccuracy)],
            ["Точность по видимым", show(m.spottedAccuracy, 1, "%"), spottedAccuracyLevel(m.spottedAccuracy)],
            ["TTD", show(m.reactionMs, 0, " мс"), ttdLevel(m.reactionMs)], ["Preaim", show(m.preaim, 1, "°"), cspLevel(m.preaim)],
            ["Контрстрейф", show(m.counterStrafing, 1, "%")], [count.label, count.value], ["Винрейт", winrateDisplay(m.winrate)],
            ["Средний рейтинг за матч", show(matches?.avgRating, 1)], ["Сильные матчи (3.0+)", some(matches?.strongShare, (v) => `${Math.round(v * 100)}%`)],
            ["Первый матч", some(d.firstMatchDate, date)],
          ] : []} />
          {matches && matches.recent.length > 0 && (
            <Group title="Последние матчи" lines={matches.recent.slice(0, 6).map((x, i) => [`${i + 1}. ${mapName(x.map) ?? "Карта неизвестна"}, ${ago(x.playedAt)}`, show(x.rating, 1)])} />
          )}
          <Group title="Оценка программы, на класс не влияет" lines={[
            ["Репутация", rep && `${rep.score} / 100, ${TIER_LABELS[rep.tier].toLowerCase()}`], ["Уровень игры", d ? `${d.score} / 100` : null],
            ["Выше среднего", d ? `${Math.round(d.outlier)} / 100` : null],
          ]}>
            {rep && rep.reasons.length > 0 && <ul>{rep.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
          </Group>
          {r.steamId && (
            <Group title="SteamID64">
              <p className="id">{r.steamId}<button type="button" className="tab" onClick={() => void copy(r.steamId!)}>{result === "copied" ? "Скопировано" : result === "failed" ? "Не вышло" : "Копировать"}</button></p>
            </Group>
          )}
        </div>
        <p className="say">{DISCLAIMER}</p>
      </div>
    </dialog>
  );
}
