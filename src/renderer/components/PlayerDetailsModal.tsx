import { useEffect } from "react";
import { Check, Copy, Database, ExternalLink, ShieldAlert, X } from "lucide-react";
import type { AxisLevel, LobbyRow } from "../../shared/types";
import { verdictOf } from "../../shared/verdict";
import { ClassBadge, mapName, SideEmblem, TIER_LABELS } from "../brand";
import { bridge } from "../bridge";
import { useCopy } from "../copy-text";
import {
  ago,
  clutchDisplay,
  cspLevel,
  headshotFact,
  matchesFact,
  metText,
  ratingDisplay,
  show,
  spottedAccuracyLevel,
  sprayAccuracyLevel,
  ttdLevel,
  winrateDisplay,
} from "../parts";
import { PlayerRanks } from "../ranks";
import { CsstSection } from "../sites";
import { grouped, hoursText } from "../site-facts";

const LEVEL_WORDS: Record<AxisLevel, string> = { LOW: "НИЗК.", MEDIUM: "СРЕД.", HIGH: "ВЫС." };

interface PlayerDetailsModalProps {
  player: LobbyRow;
  onClose: () => void;
}

export function PlayerDetailsModal({ player: r, onClose }: PlayerDetailsModalProps) {
  const { result: copied, copy } = useCopy();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const d = r.detail;
  const m = d?.metrics ?? null;
  const matches = d?.matches ?? null;
  const hs = m ? headshotFact(m) : null;
  const rep = r.reputation && r.reputation.score !== null ? r.reputation : null;

  const copySteamId = async () => {
    if (r.steamId) await copy(r.steamId);
  };

  const statsSourceLabel = d
    ? d.source === "leetify"
      ? "Публичный API Leetify"
      : "csst.at (Leetify не знает игрока)"
    : r.status === "loading"
      ? "Загружаем…"
      : "Статистики нет";

  const profileCoverage = d
    ? matches
      ? `Открытая история матчей (последние ${matches.count})`
      : "Только общая статистика (приватный профиль или нет недавних матчей)"
    : r.note ?? "—";

  const discoverySource =
    r.via === "manual"
      ? "Добавлен вручную или по профилю, открытому в оверлее Steam"
      : r.via === "profile"
        ? "Мини-профиль Steam (друг)"
        : "Состав матча / «Недавние игроки» Steam";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="player-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-head">
          <div className="modal-title-group">
            {r.side && <SideEmblem side={r.side} />}
            <h2 id="player-modal-title" className="modal-title">
              {r.name}
            </h2>
            {r.isLocal && <span className="you">вы</span>}
            {r.friend && <span className="group-badge">друг</span>}
            {r.met && <span className="group-badge">{metText(r.met)}</span>}
            {r.groupName && <span className="group-badge">{r.groupName}</span>}
            {r.via === "manual" && <span className="group-badge">вручную</span>}
            {r.via === "profile" && <span className="group-badge">возможно</span>}
            <PlayerRanks m={m} csst={r.csst} />
          </div>

          <div className="modal-head-actions">
            {r.classification && <ClassBadge value={r.classification} />}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть" title="Закрыть (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {r.status === "ok" && (
            <div className="detail-section">
              <div className="section-label">Почему такой класс</div>
              <ul className="detail-reasons">
                {verdictOf(r).steps.map((s) => <li key={s.text}>{s.tone === "bad" ? <strong>{s.text}</strong> : s.text}</li>)}
              </ul>
            </div>
          )}

          {/* Scores & Findings */}
          {(rep || d) && (
            <div className="detail-score-grid">
              {rep && (
                <div className="detail-score-box">
                  <div className="xs muted">Репутация</div>
                  <div className="detail-score-val tabular-nums">
                    <strong>{rep.score}</strong>
                    <span className="muted"> / 100</span>
                  </div>
                  <div className="xs muted">
                    {TIER_LABELS[rep.tier]} · уверенность {Math.round(rep.confidence * 100)}%
                  </div>
                </div>
              )}

              {d && (
                <div className="detail-score-box">
                  <div className="xs muted">Уровень игры</div>
                  <div className="detail-score-val tabular-nums">
                    <strong>{d.score}</strong>
                    <span className="muted"> / 100</span>
                  </div>
                  <div className="xs muted">Индекс выброса: {Math.round(d.outlier)} / 100</div>
                </div>
              )}
            </div>
          )}

          {rep && rep.reasons.length > 0 && (
            <div className="detail-section">
              <div className="section-label">Репутация: что настораживает (на класс не влияет)</div>
              <ul className="detail-reasons">
                {rep.reasons.map((reason, i) => (
                  <li key={i}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {!d && !rep && (
            <div className="banner info">
              <div className="banner-body">
                <span>{r.note ?? "Подробной статистики по этому игроку пока нет."}</span>
              </div>
            </div>
          )}

          {/* Data Sources & Provenance */}
          <div className="detail-section">
            <div className="section-label">
              <Database size={12} style={{ verticalAlign: "-1px", marginRight: 5 }} />
              Источники данных
            </div>
            <dl className="detail-kv-grid">
              <dt>Статистика</dt>
              <dd>{statsSourceLabel}</dd>
              <dt>Охват профиля</dt>
              <dd>{profileCoverage}</dd>
              <dt>Как найден</dt>
              <dd>{discoverySource}</dd>
              <dt>CSRep.GG</dt>
              <dd>{r.csrep ? "Есть данные" : "Нет данных (сайт недоступен или ждёт проверку)"}</dd>
              <dt>csst.at</dt>
              <dd>{r.csst ? "Есть данные" : "Нет данных"}</dd>
              {d?.firstMatchDate && (
                <>
                  <dt>Первый матч на Leetify</dt>
                  <dd>{new Date(d.firstMatchDate).toLocaleDateString("ru-RU")}</dd>
                </>
              )}
              {r.steamId && (
                <>
                  <dt>SteamID64</dt>
                  <dd className="detail-steamid">
                    <span className="tabular-nums">{r.steamId}</span>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => void copySteamId()}
                      title="Скопировать SteamID64"
                    >
                      {copied === "copied" ? <Check size={11} /> : copied === "failed" ? <X size={11} /> : <Copy size={11} />}
                      <span>{copied === "copied" ? "Скопировано" : copied === "failed" ? "Не вышло" : "Копировать"}</span>
                    </button>
                  </dd>
                </>
              )}
            </dl>
          </div>

          {/* Performance & Aim Metrics */}
          {d && m && (
            <div className="detail-section">
              <div className="section-label">Показатели игрока (Leetify)</div>
              <dl className="detail-metrics-grid">
                <MetricItem label="Рейтинг Leetify" value={ratingDisplay(m.leetify)} level={d.levels.rating} />
                <MetricItem label="Aim" value={show(m.aim)} level={d.levels.aim} />
                <MetricItem label="Clutch" value={clutchDisplay(m.clutch)} level={d.levels.clutch} />
                <MetricItem label="Позиционка" value={show(m.positioning)} />
                <MetricItem label="Гранаты" value={show(m.utility)} />
                <MetricItem label="Открытия" value={show(m.opening)} />
                {m.ctOpeningDuel !== null && <MetricItem label="Первые дуэли за CT" value={show(m.ctOpeningDuel, 1, "%")} />}
                {m.tOpeningDuel !== null && <MetricItem label="Первые дуэли за T" value={show(m.tOpeningDuel, 1, "%")} />}
                {hs && <MetricItem label={hs.label} value={hs.value} level={hs.level as AxisLevel} />}
                <MetricItem
                  label="Точность спрея"
                  value={show(m.sprayAccuracy, 1, "%")}
                  level={sprayAccuracyLevel(m.sprayAccuracy) as AxisLevel}
                />
                <MetricItem
                  label="Точность по видимым"
                  value={show(m.spottedAccuracy, 1, "%")}
                  level={spottedAccuracyLevel(m.spottedAccuracy) as AxisLevel}
                />
                <MetricItem
                  label="Время до урона"
                  value={show(m.reactionMs, 0, " мс")}
                  level={ttdLevel(m.reactionMs) as AxisLevel}
                />
                <MetricItem label="Префайр (preaim)" value={show(m.preaim, 1, "°")} level={cspLevel(m.preaim) as AxisLevel} />
                <MetricItem label="Контрстрейф" value={show(m.counterStrafing, 1, "%")} />
                <MetricItem label={matchesFact(d).label} value={matchesFact(d).value} />
                <MetricItem label="Винрейт" value={winrateDisplay(m.winrate)} />
                {matches && (
                  <>
                    <MetricItem label="Средний рейтинг за матч" value={show(matches.avgRating, 1)} />
                    <MetricItem
                      label="Сильные матчи (3.0+)"
                      value={`${Math.round(matches.strongShare * 100)}%`}
                    />
                  </>
                )}
              </dl>
            </div>
          )}

          {/* Recent Matches */}
          {matches && matches.recent.length > 0 && (
            <div className="detail-section">
              <div className="section-label">Последние матчи ({matches.recent.length})</div>
              <div className="detail-recent-list">
                {matches.recent.slice(0, 6).map((x, i) => (
                  <div key={i} className="detail-recent-row">
                    <span>{mapName(x.map) ?? "Неизвестная карта"}</span>
                    <span className="tabular-nums">{show(x.rating, 1)}</span>
                    <span className="muted">{ago(x.playedAt)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Leetify Bans (if any) */}
          {d?.bans && d.bans.length > 0 && (
            <div className="detail-section">
              <div className="section-label">
                <ShieldAlert size={12} style={{ verticalAlign: "-1px", marginRight: 5 }} />
                Баны по данным Leetify ({d.bans.length})
              </div>
              <ul className="detail-reasons">
                {d.bans.map((b, i) => (
                  <li key={i}>
                    <strong>{b.platform ?? "Неизвестная платформа"}</strong>
                    {b.nickname ? ` (${b.nickname})` : ""}
                    {b.bannedSince ? ` — с ${new Date(b.bannedSince).toLocaleDateString("ru-RU")}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* CSRep.GG Enrichment */}
          {r.csrep && (
            <div className="detail-section">
              <div className="section-label">
                <ShieldAlert size={12} style={{ verticalAlign: "-1px", marginRight: 5 }} />
                CSRep.GG: аккаунт и доверие
              </div>
              <dl className="detail-kv-grid">
                <dt>CSRep Trust Score</dt>
                <dd className="tabular-nums">{r.csrep.trustScore !== null ? `${r.csrep.trustScore}%` : "—"}</dd>
                {r.csrep.statisticalTrust != null && (
                  <>
                    <dt>Статистическое доверие</dt>
                    <dd className="tabular-nums">{r.csrep.statisticalTrust}</dd>
                  </>
                )}
                {r.csrep.accountFlagsScore != null && (
                  <>
                    <dt>Флаги аккаунта (балл)</dt>
                    <dd className="tabular-nums">{r.csrep.accountFlagsScore}</dd>
                  </>
                )}
                {r.csrep.anomaliesScore != null && (
                  <>
                    <dt>Аномалии (балл)</dt>
                    <dd className="tabular-nums">{r.csrep.anomaliesScore}</dd>
                  </>
                )}
                {r.csrep.accountBonusPct != null && (
                  <>
                    <dt>Бонус аккаунта</dt>
                    <dd className="tabular-nums">
                      {r.csrep.accountBonusPct >= 0 ? `+${r.csrep.accountBonusPct}%` : `${r.csrep.accountBonusPct}%`}
                    </dd>
                  </>
                )}
                <dt>Часы в CS2</dt>
                <dd className="tabular-nums">{r.csrep.cs2Hours !== null ? hoursText(r.csrep.cs2Hours) : "—"}</dd>
                <dt>Баны</dt>
                <dd className={`tabular-nums${r.csrep.bansCount > 0 ? " tone-bad" : ""}`}>{r.csrep.bansCount}</dd>
                <dt>Флаги</dt>
                <dd className={`tabular-nums${r.csrep.flagsCount > 0 ? " tone-warn" : ""}`}>{r.csrep.flagsCount}</dd>
                <dt>Инвентарь</dt>
                <dd className="tabular-nums">
                  {r.csrep.inventoryUsd !== null ? `$${grouped(r.csrep.inventoryUsd)}` : "—"}
                </dd>
              </dl>

              {(r.csrep.hltvRating != null ||
                r.csrep.kdRatio != null ||
                r.csrep.adr != null ||
                r.csrep.kastPct != null ||
                r.csrep.reactionMs != null ||
                r.csrep.preaim != null ||
                r.csrep.aimAccuracy != null ||
                r.csrep.headAccuracy != null ||
                r.csrep.wallbangKillPct != null ||
                r.csrep.smokeKillPct != null) && (
                <>
                  <div className="section-label" style={{ marginTop: 10 }}>
                    CSRep.GG: статистика
                  </div>
                  <dl className="detail-metrics-grid">
                    {r.csrep.hltvRating != null && (
                      <MetricItem label="HLTV Rating 2.0" value={r.csrep.hltvRating.toFixed(2)} />
                    )}
                    {r.csrep.kdRatio != null && <MetricItem label="K/D Ratio" value={r.csrep.kdRatio.toFixed(2)} />}
                    {r.csrep.adr != null && <MetricItem label="ADR" value={r.csrep.adr.toFixed(1)} />}
                    {r.csrep.kastPct != null && <MetricItem label="KAST" value={`${r.csrep.kastPct.toFixed(1)}%`} />}
                    {r.csrep.reactionMs != null && (
                      <MetricItem label="Время реакции" value={`${Math.round(r.csrep.reactionMs)} мс`} />
                    )}
                    {r.csrep.preaim != null && (
                      <MetricItem label="Прицел / префайр" value={`${r.csrep.preaim.toFixed(1)}°`} />
                    )}
                    {r.csrep.aimAccuracy != null && (
                      <MetricItem label="Точность" value={`${r.csrep.aimAccuracy.toFixed(1)}%`} />
                    )}
                    {r.csrep.headAccuracy != null && (
                      <MetricItem label="Точность в голову" value={`${r.csrep.headAccuracy.toFixed(1)}%`} />
                    )}
                    {r.csrep.wallbangKillPct != null && (
                      <MetricItem label="Убийства прострелом" value={`${r.csrep.wallbangKillPct.toFixed(1)}%`} />
                    )}
                    {r.csrep.smokeKillPct != null && (
                      <MetricItem label="Убийства через смок" value={`${r.csrep.smokeKillPct.toFixed(1)}%`} />
                    )}
                  </dl>
                </>
              )}
            </div>
          )}

          {/* csst.at */}
          {r.csst && (
            <div className="detail-section">
              <div className="section-label">
                <Database size={12} style={{ verticalAlign: "-1px", marginRight: 5 }} />
                csst.at: Premier, FACEIT, аккаунт Steam
              </div>
              <CsstSection c={r.csst} />
            </div>
          )}
        </div>

        <div className="modal-foot">
          {r.steamId && (
            <>
              <button type="button" className="btn btn-sm" onClick={() => void bridge.openPlayer(r.steamId!)}>
                <ExternalLink size={13} />
                <span>Leetify</span>
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void bridge.openCsrepPlayer(r.steamId!)}>
                <ExternalLink size={13} />
                <span>CSRep.GG</span>
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void bridge.openCsstPlayer(r.steamId!)}>
                <ExternalLink size={13} />
                <span>csst.at</span>
              </button>
            </>
          )}
          <span className="row-spacer" />
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}

function MetricItem({ label, value, level }: { label: string; value: string; level?: AxisLevel }) {
  const showLevel = level && level !== "LOW";
  return (
    <div className="detail-metric-item">
      <dt>{label}</dt>
      <dd className="tabular-nums">
        <span>{value}</span>
        {showLevel && <span className={`lvl lvl-${level.toLowerCase()}`}>{LEVEL_WORDS[level]}</span>}
      </dd>
    </div>
  );
}
