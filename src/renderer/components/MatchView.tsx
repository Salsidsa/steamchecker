import { memo, useMemo, useState } from "react";
import { AlertTriangle, Crosshair, ExternalLink, Info, Loader2, Search, Trash2, UserPlus } from "lucide-react";
import type { AppState, LobbyRow } from "../../shared/types";
import { DISCLAIMER, mapName, SideEmblem } from "../brand";
import { bridge } from "../bridge";
import { groupColor } from "../group-color";
import { GroupStack } from "../group-stack";
import { metText, PlayerClass } from "../parts";
import { PlayerRanks } from "../ranks";
import { CsrepLine, CsstLine, MissingLine } from "../lobby-board";
import { PlayerDetailsModal } from "./PlayerDetailsModal";

const MODES: Record<string, string> = {
  premier: "Premier", competitive: "Соревновательный", wingman: "Напарники", casual: "Обычный", deathmatch: "Бой насмерть",
  warmup: "Разминка", live: "Идёт игра", intermission: "Перерыв", gameover: "Матч окончен",
};
const modeName = (m: string | null) =>
  m ? MODES[m] ?? m.charAt(0).toUpperCase() + m.slice(1).replace(/_/g, " ") : null;

export function MatchView({ s }: { s: AppState }) {
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const rows = s.lobby.rows;
  const selectedPlayer = useMemo(
    () => (selectedSlot !== null ? rows.find((r) => r.slot === selectedSlot) ?? null : null),
    [rows, selectedSlot],
  );
  const checkedOnly = !s.match && rows.length > 0;
  const title = checkedOnly
    ? "Проверенные игроки"
    : s.match
      ? [mapName(s.match.map), modeName(s.match.mode)].filter(Boolean).join(" · ") || "Текущий матч"
      : "Текущий матч";

  const loadingCount = rows.filter((r) => r.status === "loading").length;
  const settledCount = rows.length - loadingCount;
  const progressPct = rows.length > 0 ? Math.round((settledCount / rows.length) * 100) : 0;

  return (
    <>
      <section className="panel">
        <div className="match-summary">
          <div className="match-title-row">
            <h2 className="match-title">{title}</h2>
            {s.match?.phase && <span className="pill-tag accent">{modeName(s.match.phase)}</span>}
            {s.game.source === "replay" && (
              <span className="pill-tag" title="Воспроизводится запись, а не живые данные">
                Запись
              </span>
            )}
          </div>

          {rows.length > 0 && (
            <span className="xs muted tabular-nums">
              проверено {settledCount}/{rows.length}
              {loadingCount > 0 ? ` (загружается ${loadingCount}…)` : ""}
            </span>
          )}
        </div>

        {rows.length > 0 && loadingCount > 0 && (
          <div className="lookup-progress" aria-label="Прогресс проверки игроков">
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <span className="xs muted tabular-nums">{progressPct}%</span>
          </div>
        )}

        {s.game.problem && (
          <div className="banner warn" style={{ marginTop: 12 }}>
            <div className="banner-body">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{s.game.problem}</span>
            </div>
          </div>
        )}

        {s.game.rosterUnavailable && (
          <div className="banner info" style={{ marginTop: 12 }}>
            <div className="banner-body">
              <span>
                <strong>Community-сервер или оффлайн-матч:</strong> Steam не сообщает игроков таких матчей, поэтому
                приложение не найдёт их само. Добавьте игроков вручную ниже.
              </span>
            </div>
          </div>
        )}

        {s.match?.missing && <MissingLine missing={s.match.missing} />}

        {s.lobby.error && (
          <div className="banner error" style={{ marginTop: 12 }}>
            <div className="banner-body">{s.lobby.error}</div>
          </div>
        )}

        {s.game.hint && (
          <p className="small muted" style={{ margin: "10px 0 0" }}>
            {s.game.hint}
          </p>
        )}

        {rows.length > 0 ? (
          <div style={{ marginTop: 14 }}>
            <LobbyTable rows={rows} checks={s.sitesNeedingCheck} onInspect={setSelectedSlot} />
            {s.game.source === "steam" && !checkedOnly && (
              <p className="xs muted" style={{ margin: "12px 0 0", lineHeight: 1.45 }}>
                Игроки берутся из списка «Недавние игроки» Steam, поэтому команды неизвестны. Автоматически проверяются
                первые 10 игроков лобби; добавленные вручную проверяются всегда.
              </p>
            )}
          </div>
        ) : !s.game.problem ? (
          <div className="empty-state">
            <div className="empty-icon">
              {s.game.running ? <Loader2 size={18} /> : <Crosshair size={18} />}
            </div>
            <div style={{ fontWeight: 500, color: "var(--theme-text-main)" }}>
              {s.game.rosterUnavailable
                ? "Игроки ещё не добавлены"
                : s.game.running
                  ? "CS2 запущена — ждём матч"
                  : "Ждём запуска CS2"}
            </div>
            <div className="small muted">
              {s.game.source === "steam"
                ? "Игроки появятся сами, когда загрузится матч. Или проверьте игрока вручную ниже."
                : "Игроки появятся сами, когда загрузится матч."}
            </div>
          </div>
        ) : null}

        {s.game.source === "steam" && (
          <>
            <hr className="divider" />
            <AddPlayerForm />
          </>
        )}
      </section>

      <p className="xs dim" style={{ margin: 0, lineHeight: 1.5 }}>
        {DISCLAIMER}
      </p>

      {selectedPlayer && <PlayerDetailsModal player={selectedPlayer} onClose={() => setSelectedSlot(null)} />}
    </>
  );
}

function AddPlayerForm() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      if (await bridge.addPlayer(text)) setText("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="row">
      <div className="input-wrap">
        <input
          className="input"
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="Проверить игрока: SteamID64, SteamID2/3 или ссылка на профиль Steam / Leetify"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
        />
      </div>
      <button type="button" className="btn btn-primary" disabled={!text.trim() || busy} onClick={() => void add()}>
        {busy ? <Loader2 size={14} /> : <UserPlus size={14} />}
        <span>{busy ? "Добавляем…" : "Добавить"}</span>
      </button>
    </div>
  );
}

function LobbyTable({ rows, checks, onInspect }: { rows: LobbyRow[]; checks: string[]; onInspect: (slot: number) => void }) {
  const { groupSizes, teams } = useMemo(() => {
    const sizes = new Map<string, number>();
    const ct: LobbyRow[] = [];
    const t: LobbyRow[] = [];
    const other: LobbyRow[] = [];
    let hasSide = false;
    for (const r of rows) {
      if (r.groupId) sizes.set(r.groupId, (sizes.get(r.groupId) ?? 0) + 1);
      if (r.side === "CT") {
        hasSide = true;
        ct.push(r);
      } else if (r.side === "T") {
        hasSide = true;
        t.push(r);
      } else {
        other.push(r);
      }
    }
    const grouped: [string, LobbyRow[]][] = [
      ["Спецназ (CT)", ct],
      ["Террористы (T)", t],
      [hasSide ? "Остальные" : "Игроки", other],
    ];
    return { groupSizes: sizes, teams: grouped.filter(([, list]) => list.length > 0) };
  }, [rows]);

  return (
    <div className="lobby">
      {teams.map(([label, list]) => (
        <div key={label} className="team">
          <div className="team-label">
            <span>{label}</span>
            <span className="tabular-nums">{list.length}</span>
          </div>
          {list.map((r) => (
            <LobbyLine
              key={r.slot}
              r={r}
              groupSize={r.groupId ? (groupSizes.get(r.groupId) ?? 0) : 0}
              checks={checks}
              onInspect={onInspect}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

const LobbyLine = memo(function LobbyLine({
  r,
  groupSize,
  checks,
  onInspect,
}: {
  r: LobbyRow;
  groupSize: number;
  checks: string[];
  onInspect: (slot: number) => void;
}) {
  const groupStyle = r.groupId ? { borderLeftColor: groupColor(r.groupId) } : undefined;
  return (
    <div className={`player${r.isLocal ? " is-local" : ""}`} style={groupStyle}>
      {r.side && <SideEmblem side={r.side} />}
      <GroupStack size={groupSize} label={r.groupName} />
      <div className="player-main">
        <div className="player-line">
          <button
            type="button"
            className="player-name"
            title="Подробности об игроке и источники данных"
            onClick={() => onInspect(r.slot)}
          >
            {r.name}
          </button>
          <PlayerRanks m={r.detail?.metrics} faceit={r.faceit} csst={r.csst} />
          {(r.isLocal || r.via || r.friend || r.met) && <PlayerTags r={r} />}
        </div>
      </div>
      <PlayerClass r={r} />
      <button
        type="button"
        className="icon-btn"
        onClick={() => onInspect(r.slot)}
        title="Подробная статистика и источники"
        aria-label="Подробная статистика и источники"
      >
        <Info size={14} />
      </button>
      {r.steamId && r.status !== "skipped" && (
        <>
          <button
            type="button"
            className="leetify-link"
            onClick={() => bridge.openPlayer(r.steamId!)}
            title="Открыть на Leetify"
          >
            Leetify
          </button>
          <button
            type="button"
            className="leetify-link"
            onClick={() => bridge.openCsrepPlayer(r.steamId!)}
            title="Открыть на CSRep.GG"
          >
            CSRep
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => bridge.openCsstPlayer(r.steamId!)}
            title="Открыть на csst.at"
            aria-label="Открыть на csst.at"
          >
            <ExternalLink size={13} />
          </button>
        </>
      )}
      {r.via === "manual" && r.steamId && (
        <button
          type="button"
          className="icon-btn danger"
          title="Убрать игрока из списка"
          aria-label="Убрать игрока"
          onClick={() => void bridge.removePlayer(r.steamId!)}
        >
          <Trash2 size={14} />
        </button>
      )}
      {!r.steamId && r.status === "no-steam-id" && (
        <span title="SteamID неизвестен">
          <Search size={13} className="dim" />
        </span>
      )}
      {r.status === "ok" && (
        <div className="match-stats">
          <CsrepLine c={r.csrep} missing={checks.includes("csrep.gg") ? "нет доступа (нужна проверка Cloudflare)" : "нет данных"} />
          <CsstLine c={r.csst} />
        </div>
      )}
    </div>
  );
});

/** "you", a friend, a player met before, and how a player not from Steam's list was found. */
function PlayerTags({ r }: { r: LobbyRow }) {
  return (
    <span className="player-tags">
      {r.isLocal && <span className="you">вы</span>}
      {r.friend && <span className="group-badge">друг</span>}
      {r.met && <span className="group-badge" title="В Premier и Соревновательном, за последний год">{metText(r.met)}</span>}
      {r.via === "profile" && (
        <span
          className="group-badge"
          title="Найден по странице профиля Steam, которая может отставать на десять минут: этот друг может быть не в вашем матче"
        >
          возможно
        </span>
      )}
      {r.via === "manual" && (
        <span className="group-badge" title="Добавлен вручную или по профилю, открытому в оверлее Steam">
          вручную
        </span>
      )}
    </span>
  );
}
