// The app's window: one page with what the app is doing, the address of the list for Steam's overlay, the siren, the sites with
// their keys, and the app itself. The players are shown only in the game (web.tsx). The window is as tall as this page.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Page } from "./board/Board";
import { bridge } from "./bridge";
import { Gate } from "./components/Gate";
import { Notes } from "./components/Notes";
import { ProgramPanel, SirenPanel, Update } from "./components/Settings";
import { Sources } from "./components/Sources";
import { useAppState } from "./useAppState";
import { useSiren } from "./use-siren";
import leetifyBadge from "../../assets/Leetify-Badge-White-Small.png";
import "./board/board.css";
import "./window.css";

function App() {
  const s = useAppState();
  useSiren(s); // the window may be hidden in the tray: main.ts lets it play all the same
  if (!s) return null;
  return (
    <Page className="window" foot={<>
      <Update version={s.version} u={s.update} />
      <span className="dim">Форк CS2Clean (AGPL-3.0)</span>
      <button type="button" className="badge" onClick={() => void bridge.openLeetify()} title="Data Provided by Leetify"><img src={leetifyBadge} alt="Data Provided by Leetify" /></button>
    </>}>
      <Notes s={s} />
      <main className="deck">
        <Gate s={s} />
        <SirenPanel siren={s.siren} />
        <Sources s={s} />
        <ProgramPanel s={s} />
      </main>
    </Page>
  );
}

const root = document.getElementById("root")!;
new ResizeObserver(() => void bridge.fitWindow(Math.ceil(root.getBoundingClientRect().height))).observe(root);
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
