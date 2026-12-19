// The player list for the Steam overlay's browser (see main/web-overlay-server.ts): every player of the match with
// CSRep's and csst.at's numbers, driven by the mouse. Reads the app's state over the local server.

import "./web-bridge"; // first: bridge.ts must find the HTTP bridge
import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { Clock, EmptyLobby, Lobby, Page, usePicked } from "./board/Board";
import { boardOf, type Board } from "./board/model";
import { useAppState } from "./useAppState";
import "./board/board.css";

function Match({ b }: { b: Board }) {
  const picked = usePicked(b.players);
  return (
    <Page bar={<><span>◆ {b.map}</span><Clock /><span>Игроки [{b.count}]</span></>}
      foot={<>
        <button type="button" className="tab" onClick={() => picked.step(-1)}>&lt; Пред</button><p>{b.hint}</p>
        <button type="button" className="tab" onClick={() => picked.step(1)}>След &gt;</button>
      </>}>
      <Lobby b={b} picked={picked} />
    </Page>
  );
}

/** Nothing to list: no match, or no app to ask. */
const Nothing = ({ left, text, hint }: { left: string; text: string; hint: string }) => (
  <Page bar={<><span>◆ {left}</span><Clock /><span /></>} foot={<p>{hint}</p>}><EmptyLobby text={text} /></Page>
);

function Overlay() {
  const s = useAppState(), b = useMemo(() => s && boardOf(s), [s]);
  if (!b) return <Nothing left="SteamChecker" text="Подключаемся к программе…" hint="SteamChecker должен быть запущен" />;
  return b.players.length ? <Match b={b} /> : <Nothing left={b.map} text={b.empty} hint={b.hint} />;
}

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <Overlay />
    </StrictMode>,
  );
