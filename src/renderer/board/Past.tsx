// The past matches on the Steam-overlay page: the list of them, and one of them with its two teams. past-model.ts says what they show.

import { useEffect, useMemo, useState } from "react";
import type { AppState, PastMatchSummary, PastMatchView } from "../../shared/types";
import { mapName } from "../brand";
import { readPast } from "../web-bridge";
import { Clock, Dossier, Page, Rings, Tags, useParty, usePicked, Word } from "./Board";
import { GAME, pastOf, USUAL, whenText, type PastBoard, type PastPlayer, type PastTeam } from "./past-model";

const POLL_MS = 3000;

export const PastList = ({ list, onOpen }: { list: PastMatchSummary[]; onOpen: (id: string) => void }) => (
  <div className="pasts">
    <h3>Прошлые матчи</h3>
    {list.map((m) => (
      <button key={m.id} type="button" className="past-row" onClick={() => onOpen(m.id)}>
        <b>{mapName(m.map) ?? "Матч"}</b>
        <span className="sc">{m.score?.join(":")}</span>
        <span>{whenText(m.at)}</span>
        <span className={m.worth ? "worth some" : "worth"}>Подозр.: {m.worth}</span>
      </button>
    ))}
  </div>
);

const Was = ({ text }: { text: string | null }) => text && <span className="was">{text}</span>;

function Row({ x, full, picked, mate, join, onPick, onParty }: { x: PastPlayer; full: boolean; picked: boolean; mate: boolean; join: string; onPick: (id: string) => void; onParty: (id: string | null) => void }) {
  const { p } = x;
  return (
    <button type="button" className={`row ${p.show}${mate ? " mate" : ""}${join}`} aria-pressed={picked} title={[p.word, p.note].filter(Boolean).join(". ")} onClick={() => onPick(p.id)}>
      <span className="fill" />
      <span className="nm">{p.name}<Tags p={p} onParty={onParty} /></span>
      {full && GAME.map((label, i) => <span key={label} className="n">{x.game?.[i] ?? "–"}</span>)}
      {x.usual.map((c) => <span key={c.label} className={c.marked ? "n hit" : "n"}><Was text={c.was} /><span className="v">{c.text}</span></span>)}
      <b className="tag"><Was text={x.score.was} />{x.score.text}</b>
    </button>
  );
}

const Heads = ({ full }: { full: boolean }) => (
  <>
    {full && <div className="cols groups" aria-hidden="true"><span className="g1">В этом матче</span><span className="g2">Обычно</span></div>}
    <div className="cols" aria-hidden="true"><span className="first">Игрок</span>{full && GAME.map((x) => <span key={x}>{x}</span>)}{USUAL.map((x) => <span key={x}>{x}</span>)}<span className="last">Баллы</span></div>
  </>
);

function Teams({ b, back }: { b: PastBoard; back: () => void }) {
  const players = useMemo(() => b.teams.flatMap((t) => t.players.map((x) => x.p)), [b]);
  const worst = players.reduce((w, x, i) => (!x.tags.includes("вы") && (x.score ?? -1) > (players[w].score ?? -1) ? i : w), 0);
  const { p, at, loud, pick } = usePicked(players, worst), { join, onParty } = useParty(players);
  const team = (t: PastTeam, i: number) => (
    <section className="win list" key={t.name}>
      <h2>{t.name}{t.won && <em className="won">победа</em>}<span>{t.score}</span></h2>
      <div className="in"><div className={b.full ? "rows" : "rows plain"}>
        {i === 0 && <Heads full={b.full} />}
        {t.players.map((x) => <Row key={x.p.id} x={x} full={b.full} picked={x.p.id === p.id} mate={p.mates.some((m) => m.id === x.p.id)} join={join(x.p.id)} onPick={pick} onParty={onParty} />)}
      </div></div>
    </section>
  );
  return (
    <Page left={<button type="button" className="tab" onClick={back}>К матчам</button>}
      foot={<p>{b.note || <>«Было→стало» там, где цифры изменились после матча{b.full && <span className="tip">Таблица счёта: Leetify</span>}</>}</p>}>
      <main className="board gone">
        <header className="win banner">
          <Word className="mapart" word={b.map.toUpperCase()} />
          <div className="suns"><Rings /><Rings from={15} /></div>
          <p>{b.score && <b className="big">{b.score}</b>}<span>{b.when}</span></p>
        </header>
        {b.teams.map(team)}
        <aside className={p.show === "VERY_HIGH" ? "win card bad" : "win card"}>
          <h2>досье<span>[{at + 1}/{players.length}]</span></h2>
          <Dossier key={p.id} p={p} loud={loud} pick={pick} />
        </aside>
      </main>
    </Page>
  );
}

/** One match, asked for again while it is open: its scoreboard and the players' new numbers come in on the way. */
export function PastGame({ id, s, back }: { id: string; s: AppState; back: () => void }) {
  const [m, setM] = useState<PastMatchView | null>(null), [gone, setGone] = useState(false);
  useEffect(() => {
    let stopped = false, last = "";
    const ask = async () => {
      try {
        const next = await readPast(id), text = JSON.stringify(next);
        if (stopped || text === last) return;
        last = text;
        setM(next);
        setGone(next === null);
      } catch { /* the app is closed or restarting: asked again */ }
    };
    void ask();
    const timer = setInterval(() => void ask(), POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [id]);
  // Only what the app says about CSRep is read of its state, so a new state alone changes nothing here.
  const b = useMemo(() => m && pastOf(m, s), [m, s.csrep.enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  if (b && b.teams.some((t) => t.players.length)) return <Teams b={b} back={back} />;
  return (
    <Page bar={<><span className="me"><i />Прошлый матч</span><span className="right"><Clock /></span></>} left={<button type="button" className="tab" onClick={back}>К матчам</button>}
      foot={<p>{gone ? "Этого матча больше нет в списке" : "Загружается"}</p>}><main className="board empty" /></Page>
  );
}
