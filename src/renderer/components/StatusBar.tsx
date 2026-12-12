import type { AppState } from "../../shared/types";

export function StatusBar({ s }: { s: AppState }) {
  const rows = s.lobby.rows;
  const loadingCount = rows.filter((r) => r.status === "loading").length;
  const loadedCount = rows.filter((r) => r.status === "ok").length;
  const flaggedCount = rows.filter(
    (r) => !r.isLocal && (r.classification === "HIGH" || r.classification === "VERY_HIGH"),
  ).length;

  const leetifyTone =
    s.leetify.needsKey ? "warn" : s.leetify.reachable === null ? "" : s.leetify.reachable ? "ok" : "bad";
  const leetifyLabel = s.leetify.needsKey
    ? "Leetify: нужен ключ"
    : s.leetify.reachable === null ? "Leetify: ожидание" : s.leetify.reachable ? "Leetify: на связи" : "Leetify: недоступен";

  const fallbackTone =
    s.leetify.fallback.working === null ? "" : s.leetify.fallback.working ? "ok" : "warn";
  const fallbackLabel =
    s.leetify.fallback.working === null
      ? "csst.at: ожидание"
      : s.leetify.fallback.working
        ? "csst.at: на связи"
        : "csst.at: недоступен";

  const csrepNeedsCheck = s.sitesNeedingCheck.includes("csrep.gg");
  const csrepTone = !s.csrep.enabled
    ? ""
    : csrepNeedsCheck
      ? "warn"
      : s.csrep.reachable === false
        ? "bad"
        : s.csrep.reachable === true
          ? "ok"
          : "";
  const csrepLabel = !s.csrep.enabled
    ? "CSRep: выключен"
    : csrepNeedsCheck
      ? "CSRep: нужна проверка"
      : s.csrep.reachable === false
        ? "CSRep: ошибка"
        : s.csrep.reachable === true
          ? "CSRep: на связи"
          : "CSRep: ожидание";

  return (
    <footer className="statusbar" aria-label="Состояние приложения">
      <div className="statusbar-group">
        <span
          className={`status-pill ${s.game.running ? "ok" : "pulse"}`}
          title={`Источник данных об игре: ${s.game.source}`}
        >
          <span className="status-dot" />
          <span>{s.game.running ? "CS2 запущена" : "Ждём CS2"}</span>
        </span>

        {rows.length > 0 && (
          <span className="status-pill tabular-nums">
            <span>
              загружено {loadedCount}/{rows.length}
              {loadingCount > 0 ? ` · в процессе ${loadingCount}` : ""}
              {flaggedCount > 0 ? ` · подозрительных ${flaggedCount}` : ""}
            </span>
          </span>
        )}
      </div>

      <div className="statusbar-group">
        <span
          className={`status-pill ${leetifyTone}`}
          title={s.leetify.hasKey ? "Ключ API Leetify задан" : "Ключа API Leetify нет (строже лимиты)"}
        >
          <span className="status-dot" />
          <span>{leetifyLabel}</span>
        </span>

        <span
          className={`status-pill ${fallbackTone}`}
          title={s.leetify.fallback.reason ?? "Premier, FACEIT и аккаунт Steam; статистика для игроков без профиля Leetify"}
        >
          <span className="status-dot" />
          <span>{fallbackLabel}</span>
        </span>

        <span className={`status-pill ${csrepTone}`} title="Состояние CSRep.GG">
          <span className="status-dot" />
          <span>{csrepLabel}</span>
        </span>

        <span
          className={`status-pill ${s.steam.hasKey ? "ok" : ""}`}
          title={s.steam.hasKey ? "Ключ Steam Web API задан" : "Необязательный ключ Steam Web API для групп друзей"}
        >
          <span className="status-dot" />
          <span>{s.steam.hasKey ? "Steam: ключ задан" : "Steam: без ключа"}</span>
        </span>
      </div>
    </footer>
  );
}
