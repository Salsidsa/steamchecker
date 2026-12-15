import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { AlertTriangle, Download, Info } from "lucide-react";
import { bridge } from "./bridge";
import { SiteCheckBanner } from "./components/SiteCheckBanner";
import { KeysView } from "./components/KeysView";
import { MatchView } from "./components/MatchView";
import { Sidebar, type NavTab } from "./components/Sidebar";
import { SettingsView } from "./components/SettingsView";
import { StatusBar } from "./components/StatusBar";
import { SteamOverlayView } from "./components/SteamOverlayView";
import { TopBar } from "./components/TopBar";
import { useTheme } from "./theme";
import { useAppState } from "./useAppState";
import { useSiren } from "./use-siren";
import "./style.css";

function App() {
  const s = useAppState();
  const theme = useTheme();
  useSiren(s); // the window may be hidden in the tray: main.ts lets it play all the same
  const [activeTab, setActiveTab] = useState<NavTab>("match");

  if (!s) return null;

  return (
    <div className="app-shell">
      <Sidebar
        s={s}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        themeMode={theme.mode}
        onCycleTheme={theme.cycleMode}
      />

      <div className="main-col">
        <TopBar s={s} activeTab={activeTab} />

        <main className="view-scroll">
          <div className="view-container">
            {s.update.state === "ready" && (
              <div className="banner info">
                <div className="banner-body">
                  <Download size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    Скачана новая версия <strong>{s.update.version ?? ""}</strong>.{" "}
                    {s.update.autoInstall
                      ? "Она установится сама, когда CS2 будет закрыт, а это окно — свёрнуто или закрыто в трей."
                      : "Программа установлена для всех пользователей, поэтому Windows спросит разрешение: нажмите «Обновить сейчас», когда удобно."}
                  </span>
                </div>
                <button type="button" className="btn btn-xs btn-primary" onClick={() => void bridge.installUpdate()}>
                  Обновить сейчас
                </button>
              </div>
            )}

            <SiteCheckBanner hosts={s.sitesNeedingCheck} />

            {s.notice && (
              <div className="banner warn">
                <div className="banner-body">
                  <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{s.notice}</span>
                </div>
              </div>
            )}

            {s.leetify.fallback.working === false && (
              <div className="banner warn">
                <div className="banner-body">
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    <strong>csst.at недоступен.</strong> Premier, FACEIT и данные аккаунта Steam сейчас не загружаются.
                    {s.leetify.fallback.reason ? ` ${s.leetify.fallback.reason}` : ""}
                  </span>
                </div>
              </div>
            )}

            {activeTab === "match" && <MatchView s={s} />}
            {activeTab === "keys" && <KeysView s={s} />}
            {activeTab === "steam-overlay" && <SteamOverlayView s={s} />}
            {activeTab === "settings" && <SettingsView s={s} theme={theme} />}
          </div>
        </main>

        <StatusBar s={s} />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
