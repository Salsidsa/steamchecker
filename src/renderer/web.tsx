// The player list for the Steam overlay's browser (see main/web-overlay-server.ts): every player of the match with
// CSRep's and csst.at's numbers, driven by the mouse. Reads the app's state over the local server.

import "./web-bridge"; // first: bridge.ts must find the HTTP bridge
import { StrictMode, useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Clock, EmptyLobby, Lobby, Page, usePicked } from "./board/Board";
import { boardOf, type Board } from "./board/model";
import { PastGame, PastList } from "./board/Past";
import { useAppState } from "./useAppState";
import "./board/board.css";

function Match({ b, left }: { b: Board; left: ReactNode }) {
  const picked = usePicked(b.players);
  return (
    <Page left={left} foot={<p><mark className="red">Красный</mark> очень высокий <mark>Белым</mark> что насторожило <span className="tip">{b.hint}</span></p>}>
      <Lobby b={b} picked={picked} />
    </Page>
  );
}

/** Nothing to list: no match, or no app to ask. */
const Nothing = ({ left, text, hint, button, children }: { left: string; text: string; hint: string; button?: ReactNode; children?: ReactNode }) => (
  <Page bar={<><span className="me"><i />{left}</span><span className="right"><Clock /></span></>} left={button} foot={<p>{hint}</p>}><EmptyLobby text={text}>{children}</EmptyLobby></Page>
);

type View = { at: "lobby" } | { at: "list" } | { at: "match"; id: string };

function Overlay() {
  const s = useAppState(), b = useMemo(() => s && boardOf(s), [s]);
  const [view, setView] = useState<View>({ at: "lobby" });
  const live = !!b?.players.length, history = s?.history ?? [];
  // A match that begins is what the page is for: it comes up by itself.
  useEffect(() => { if (live) setView({ at: "lobby" }); }, [live]);
  const back = () => setView((v) => (v.at === "match" ? { at: "list" } : { at: "lobby" }));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") back(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  if (!s || !b) return <Nothing left="SteamChecker" text="Подключаемся к программе…" hint="SteamChecker должен быть запущен" />;
  if (view.at === "match") return <PastGame key={view.id} id={view.id} s={s} back={back} />;
  const list = history.length > 0 && <PastList list={history} onOpen={(id) => setView({ at: "match", id })} />;
  if (live && view.at === "lobby")
    return <Match b={b} left={history.length > 0 && <button type="button" className="tab" onClick={() => setView({ at: "list" })}>Прошлые матчи</button>} />;
  if (live)
    return <Nothing left={b.map} text="Матч идёт, прошлые ниже" hint="Выберите матч" button={<button type="button" className="tab" onClick={back}>К лобби</button>}>{list}</Nothing>;
  return <Nothing left={b.map} text={b.empty} hint={b.hint}>{list}</Nothing>;
}

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <Overlay />
    </StrictMode>,
  );
