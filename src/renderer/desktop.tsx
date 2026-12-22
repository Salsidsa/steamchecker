// The app's window: one page in the look of an old desktop on a graphite field of dots. On the left what the app is doing (the
// map's name drawn in characters) with the address of the list for Steam's overlay, and the app's own switches; on the right
// the siren and the sites with their keys. The players are shown only in the game (web.tsx). The window is as tall as this page.

import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useClicks } from "./art/clicks";
import { setAwake, usePainter } from "./art/loop";
import { ditherField } from "./art/text-art";
import { bridge } from "./bridge";
import { Notes } from "./components/Notes";
import { Now } from "./components/Now";
import { ProgramPanel, SirenPanel, Update } from "./components/Settings";
import { Sources } from "./components/Sources";
import { useAppState } from "./useAppState";
import { useSiren } from "./use-siren";
import leetifyBadge from "../../assets/Leetify-Badge-White-Small.png";
import "@fontsource/geist/400.css";
import "@fontsource/geist/500.css";
import "@fontsource/geist/600.css";
import "@fontsource/geist/700.css";
import "@fontsource/geist-mono/400.css";
import "@fontsource/geist-mono/500.css";
import "./window.css";

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);
  return <span>{now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</span>;
}

/** The window's pictures move while it is on screen, not while it sits in the tray (main.ts says which). */
function useWindowShown(): void {
  useEffect(() => {
    void bridge.windowShown?.().then((on) => setAwake(on !== false));
    return bridge.onWindowShown?.((on) => setAwake(on));
  }, []);
}

function App() {
  const s = useAppState();
  useWindowShown();
  useSiren(s); // the window may be hidden in the tray: main.ts lets it play all the same
  const [clicks, toggleClicks] = useClicks();
  const field = usePainter((c) => ditherField(c));
  return (
    <div className="app" onPointerMove={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      field.painter.current?.point(e.clientX - r.left, e.clientY - r.top);
    }} onPointerLeave={() => field.painter.current?.point(-1e4, -1e4)}>
      <canvas className="field" ref={field.canvas} aria-hidden="true" />
      <header className="menubar">
        <span className="me"><i />SteamChecker</span>
        <span className="right">
          <button type="button" className="sound" data-clicks="self" aria-pressed={clicks} title="Звук кликов (клавиша M)" onClick={toggleClicks}><kbd>M</kbd>Звук</button>
          <span className={s?.game.running ? "lamp on" : "lamp"}>CS2</span>
          <Clock />
        </span>
      </header>
      {s && (
        <>
          <Notes s={s} />
          <main className="desk">
            <div className="col"><Now s={s} /><ProgramPanel s={s} /></div>
            <div className="col"><SirenPanel siren={s.siren} /><Sources s={s} /></div>
          </main>
          <footer className="foot">
            <Update version={s.version} u={s.update} />
            <span className="credit">Форк CS2Clean (AGPL-3.0)</span>
            <button type="button" className="badge" onClick={() => void bridge.openLeetify()} title="Data Provided by Leetify"><img src={leetifyBadge} alt="Data Provided by Leetify" /></button>
          </footer>
        </>
      )}
    </div>
  );
}

const root = document.getElementById("root")!;
new ResizeObserver(() => void bridge.fitWindow(Math.ceil(root.getBoundingClientRect().height))).observe(root);
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
