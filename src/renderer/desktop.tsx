// The app's window: tabs on top, what is going on below, and in the middle the lobby (the same list and dossier as on the
// Steam-overlay page), the keys, the overlay's address or the settings.

import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Page } from "./board/Board";
import { mapName } from "./brand";
import { bridge } from "./bridge";
import { KeysView } from "./components/KeysView";
import { MatchView } from "./components/MatchView";
import { Notes } from "./components/Notes";
import { SettingsView } from "./components/SettingsView";
import { StatusBar } from "./components/StatusBar";
import { SteamOverlayView } from "./components/SteamOverlayView";
import { useAppState } from "./useAppState";
import { useSiren } from "./use-siren";
import "./board/board.css";
import "./window.css";

const TABS = { match: "Лобби", keys: "Ключи", overlay: "Оверлей", settings: "Настройки" };
type Tab = keyof typeof TABS;

function App() {
  const s = useAppState();
  useSiren(s); // the window may be hidden in the tray: main.ts lets it play all the same
  const [tab, setTab] = useState<Tab>("match");
  if (!s) return null;

  const where = mapName(s.match?.map) ?? (s.match ? "Матч" : s.game.running ? "Ждём матч" : "Ждём CS2");
  return (
    <Page className="window"
      bar={<>
        <span>◆ {where}{s.game.source === "replay" && " (запись)"}</span>
        <nav aria-label="Разделы">
          {(Object.keys(TABS) as Tab[]).map((id) => (
            <button key={id} type="button" className="tab" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>{TABS[id]}</button>
          ))}
        </nav>
        <button type="button" className="tab" aria-pressed={s.siren.on} title="Включить или выключить сирену" onClick={() => void bridge.setSiren(!s.siren.on)}>
          Сирена {s.siren.on ? "вкл" : "выкл"}
        </button>
      </>}
      foot={<StatusBar s={s} />}>
      <div className="view">
        <Notes s={s} />
        {tab === "match" && <MatchView s={s} />}
        {tab === "keys" && <KeysView s={s} />}
        {tab === "overlay" && <SteamOverlayView url={s.webOverlayUrl} />}
        {tab === "settings" && <SettingsView s={s} />}
      </div>
    </Page>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
