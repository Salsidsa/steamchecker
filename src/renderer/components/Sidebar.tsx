import { useState } from "react";
import {
  Crosshair,
  KeyRound,
  Keyboard,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  Moon,
  Monitor,
} from "lucide-react";
import type { AppState } from "../../shared/types";
import { Logo } from "../brand";
import { bridge } from "../bridge";
import type { ThemeMode } from "../theme";
import leetifyBadge from "../../../assets/Leetify-Badge-White-Small.png";

export type NavTab = "match" | "keys" | "keybinds" | "settings";

const COLLAPSE_KEY = "cs2clean.sidebarCollapsed";

interface SidebarProps {
  s: AppState;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  themeMode: ThemeMode;
  onCycleTheme: () => void;
}

export function Sidebar({ s, activeTab, onSelectTab, themeMode, onCycleTheme }: SidebarProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === "true";
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSE_KEY, String(next));
    } catch {
      /* ignore */
    }
  };

  const hasHighPlayer = s.lobby.rows.some(
    (r) => !r.isLocal && (r.classification === "HIGH" || r.classification === "VERY_HIGH"),
  );
  const keyCount = (s.leetify.hasKey ? 1 : 0) + (s.steam.hasKey ? 1 : 0) + (s.faceit.hasKey ? 1 : 0);

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof Crosshair;
    badge?: string | number;
    alertDot?: boolean;
  }> = [
    {
      id: "match",
      label: "Матч",
      icon: Crosshair,
      badge: s.lobby.rows.length > 0 ? s.lobby.rows.length : undefined,
      alertDot: hasHighPlayer,
    },
    {
      id: "keys",
      label: "Ключи API",
      icon: KeyRound,
      badge: `${keyCount}/3`,
    },
    {
      id: "keybinds",
      label: "Клавиши и оверлей",
      icon: Keyboard,
      badge: s.overlay.mode !== "none" ? (s.overlay.visible ? "Вкл" : "Выкл") : undefined,
    },
    {
      id: "settings",
      label: "Настройки",
      icon: Settings,
      alertDot: s.sitesNeedingCheck.length > 0,
    },
  ];

  const ThemeIcon = themeMode === "dark" ? Moon : themeMode === "light" ? Sun : Monitor;
  const themeLabel = themeMode === "dark" ? "Тема: тёмная" : themeMode === "light" ? "Тема: светлая" : "Тема: системная";

  return (
    <aside className={`sidebar${collapsed ? " collapsed" : ""}`}>
      <div className="sidebar-head">
        {!collapsed ? (
          <div className="sidebar-brand">
            <Logo size={22} />
            <span className="sidebar-title">SteamChecker</span>
          </div>
        ) : (
          <button
            type="button"
            className="icon-btn"
            onClick={toggleCollapsed}
            title="Развернуть панель"
            aria-label="Развернуть панель"
          >
            <PanelLeftOpen size={16} />
          </button>
        )}

        {!collapsed && (
          <button
            type="button"
            className="icon-btn"
            onClick={toggleCollapsed}
            title="Свернуть панель"
            aria-label="Свернуть панель"
          >
            <PanelLeftClose size={16} />
          </button>
        )}
      </div>

      <nav className="sidebar-nav" aria-label="Разделы">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item${isActive ? " active" : ""}`}
              onClick={() => onSelectTab(item.id)}
              title={collapsed ? item.label : undefined}
            >
              <span className="nav-icon">
                <Icon size={16} />
                {item.alertDot && <span className="nav-alert-dot" aria-hidden="true" />}
              </span>
              {!collapsed && (
                <>
                  <span className="nav-label">{item.label}</span>
                  {item.badge !== undefined && <span className="nav-badge">{item.badge}</span>}
                </>
              )}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-foot">
        <button
          type="button"
          className="nav-item"
          onClick={onCycleTheme}
          title={collapsed ? `${themeLabel} (нажмите, чтобы сменить)` : "Тёмная / светлая / системная"}
        >
          <span className="nav-icon">
            <ThemeIcon size={16} />
          </span>
          {!collapsed && <span className="nav-label">{themeLabel}</span>}
        </button>

        {!collapsed && (
          <button
            type="button"
            className="sidebar-leetify"
            onClick={() => bridge.openLeetify()}
            title="Data Provided by Leetify"
          >
            <img src={leetifyBadge} alt="Data Provided by Leetify" />
          </button>
        )}
      </div>
    </aside>
  );
}
