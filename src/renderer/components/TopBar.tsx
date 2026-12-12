import { Bell, BellOff, Layers, Volume2 } from "lucide-react";
import type { AppState } from "../../shared/types";
import { mapName } from "../brand";
import { bridge } from "../bridge";
import type { NavTab } from "./Sidebar";

const TAB_TITLES: Record<NavTab, string> = {
  match: "Матч и лобби",
  keys: "Ключи API",
  keybinds: "Клавиши и оверлей",
  settings: "Настройки",
};

const MODES: Record<string, string> = {
  premier: "Premier", competitive: "Соревновательный", wingman: "Напарники", casual: "Обычный", deathmatch: "Бой насмерть",
  warmup: "Разминка", live: "Идёт игра", intermission: "Перерыв", gameover: "Матч окончен",
};
const modeName = (m: string | null) =>
  m ? MODES[m] ?? m.charAt(0).toUpperCase() + m.slice(1).replace(/_/g, " ") : null;

export function TopBar({ s, activeTab }: { s: AppState; activeTab: NavTab }) {
  const matchContext = s.match
    ? [mapName(s.match.map), modeName(s.match.mode), modeName(s.match.phase)].filter(Boolean).join(" · ")
    : s.game.running
      ? "CS2 запущена — ждём матч"
      : "Ждём CS2";

  const overlayCanToggle = s.overlay.mode === "window";
  const overlayOn = s.overlay.visible;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <h1 className="topbar-title">{TAB_TITLES[activeTab]}</h1>
        <span className="topbar-divider" aria-hidden="true" />
        <span className="topbar-sub">{matchContext}</span>
      </div>

      <div className="topbar-actions">
        <div className="btn-group" role="group" aria-label="Сирена">
          <button
            type="button"
            className={`btn-group-item${s.overlay.siren ? "" : " muted-state"}`}
            onClick={() => void bridge.setSiren(!s.overlay.siren)}
            title={s.overlay.siren ? "Сирена включена — нажмите, чтобы выключить" : "Сирена выключена — нажмите, чтобы включить"}
          >
            {s.overlay.siren ? <Bell size={13} /> : <BellOff size={13} />}
            <span>{s.overlay.siren ? "Сирена вкл" : "Сирена выкл"}</span>
          </button>

          <button
            type="button"
            className="btn-group-item btn-group-icon"
            onClick={() => void bridge.testSiren()}
            title="Проверить звук сирены"
            aria-label="Проверить звук сирены"
          >
            <Volume2 size={14} />
          </button>
        </div>

        {s.overlay.mode !== "none" && (
          <button
            type="button"
            className={`overlay-toggle-btn${overlayOn ? " on" : ""}`}
            disabled={!overlayCanToggle}
            onClick={() => overlayCanToggle && void bridge.toggleOverlay()}
            title={
              overlayCanToggle
                ? `Нажмите или ${s.overlay.hotkey}, чтобы ${overlayOn ? "скрыть" : "показать"} оверлей в игре`
                : `Оверлей Overwolf в игре (${s.overlay.hotkey})`
            }
          >
            <Layers size={14} />
            <span>{overlayOn ? "Оверлей вкл" : "Оверлей выкл"}</span>
            <kbd>{s.overlay.hotkey}</kbd>
          </button>
        )}
      </div>
    </header>
  );
}
