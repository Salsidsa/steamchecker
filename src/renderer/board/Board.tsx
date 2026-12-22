// The player list and the picked player's dossier, driven by the mouse or the arrow keys: what the Steam-overlay page is made
// of, in the look of the app's window (little windows of an old desktop on a graphite field of dots, the map's name drawn in
// characters). What they say is worked out in model.ts.
//
// It runs over a game, so it moves only while it is used (art/loop.ts useAwakeWhileUsed): the field drifts and thins round the
// pointer, a light passes over the map's name, the rings turn and the red row's dots crawl, for 10 seconds after the mouse or a
// key. In the game the overlay has the mouse only while it is open, so a page left pinned over the game stands still.

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useClicks } from "../art/clicks";
import { useAwakeWhileUsed, usePainter } from "../art/loop";
import { asciiWord, ditherField, textRings, type Painter } from "../art/text-art";
import { HINTS } from "../brand";
import { linksOf, PARTY, type Board, type Player, type Stat } from "./model";

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A picture on a canvas, painted by the page's clock. A new `of` (what it shows) makes it anew: the key does. */
function Live({ className, make }: { className: string; make: (c: HTMLCanvasElement) => Painter }) {
  const { canvas } = usePainter(make);
  return <canvas ref={canvas} className={className} aria-hidden="true" />;
}

/** A word in characters filling its canvas (the map's name, "LOBBY"). */
export const Word = ({ word, className }: { word: string; className: string }) => (
  <Live key={word} className={className} make={(c) => asciiWord(c, () => ({ word, band: { top: 0, height: c.clientHeight }, mark: null }), 11)} />
);

const RINGS = "STEAMCHECKER · CSREP.GG · CSST.AT · LOBBY · ";
/** `from`: which letter it starts at, so rings side by side differ. */
export const Rings = ({ from = 0 }: { from?: number }) => <Live className="rings" make={(c) => textRings(c, RINGS.slice(from) + RINGS.slice(0, from), true)} />;

export function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return <span className="when">{now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</span>;
}

/** The field of dots, the menu bar on top, the bar at the bottom, and whatever is in the middle. */
export function Page({ bar, left, foot, children }: { bar?: ReactNode; left?: ReactNode; foot: ReactNode; children: ReactNode }) {
  const awake = useAwakeWhileUsed(), [clicks, toggleClicks] = useClicks();
  const field = usePainter((c) => ditherField(c));
  return (
    <div className={awake ? "page awake" : "page"} onPointerMove={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      field.painter.current?.point(e.clientX - r.left, e.clientY - r.top);
    }} onPointerLeave={() => field.painter.current?.point(-1e4, -1e4)}>
      <canvas className="field" ref={field.canvas} aria-hidden="true" />
      {bar && <header className="menubar">{bar}</header>}
      {children}
      <footer className="foot">
        {left}
        {foot}
        <button type="button" className="sound" data-clicks="self" aria-pressed={clicks} title="Звук кликов (клавиша M)" onClick={toggleClicks}><kbd>M</kbd>Звук</button>
      </footer>
    </div>
  );
}

function Value({ s }: { s: Stat }) {
  const unit = s.text?.endsWith(" мс") ? " мс" : "";
  return (
    <span className={s.marked && s.label !== "FACEIT" ? "n hit" : "n"}>
      <span className="k">{s.label}</span>
      {s.text === null ? <i className="wait" title="Загружается" />
        : s.short ? <span className="v"><span className="long">{s.text}</span><span className="short">{s.short}</span></span>
        : <span className="v">{unit ? s.text.slice(0, -unit.length) : s.text}{unit && <small>{unit}</small>}</span>}
    </span>
  );
}

const withMates = (p: Player) => p.mates.length ? `В пати с ${p.mates.map((m) => m.name).join(", ")}` : "";

/** The marks after a name. A click on "пати" joins its players with a line until the next click; it doesn't pick the row. */
export const Tags = ({ p, onParty }: { p: Player; onParty: (id: string) => void }) => p.tags.map((x) => (
  <i key={x} {...(x === PARTY ? { className: "pt", title: "Нажмите, чтобы увидеть всю пати", onClick: (e: MouseEvent) => { e.stopPropagation(); onParty(p.id); } } : {})}>{x}</i>
));

/** The party shown: for each row, the piece of the joining line it draws, as a class; whoever isn't in it fades. */
export function useParty(players: Player[]): { join: (id: string) => string; onParty: (id: string) => void } {
  const [id, show] = useState<string | null>(null), links = linksOf(players, id);
  const shown = Object.keys(links).length > 0, inParty = (x: string) => !!links[x] && links[x] !== "pass";
  // The next click anywhere hides it, and still does what it was for. A click on a tag never gets up here.
  useEffect(() => {
    if (id === null) return;
    const hide = () => show(null);
    window.addEventListener("click", hide);
    return () => window.removeEventListener("click", hide);
  }, [id]);
  const onParty = (x: string) => show(inParty(x) ? null : x);
  return { join: (x) => (links[x] ? ` link ${links[x]}` : "") + (shown && !inParty(x) ? " off" : ""), onParty };
}

/** A player in one line. What the numbers are is said once, above the list. */
function Row({ p, picked, mate, join, onPick, onParty }: { p: Player; picked: boolean; mate: boolean; join: string; onPick: (id: string) => void; onParty: (id: string) => void }) {
  return (
    <button type="button" className={`row ${p.show}${mate ? " mate" : ""}${join}`} aria-pressed={picked} title={[p.note, withMates(p)].filter(Boolean).join(". ") || undefined} onClick={() => onPick(p.id)}>
      <span className="fill" />
      <span className="nm">{p.name}<Tags p={p} onParty={onParty} /></span>
      {p.show === "UNKNOWN" ? <span className="ask">Откройте его профиль из таблицы счёта</span> : p.stats.map((s) => <Value key={s.label} s={s} />)}
      <b className="tag">{p.word}</b>
      <span className="score">{p.score}</span>
    </button>
  );
}

const COLUMNS = ["Доверие", "Aim", "Preaim", "TTD", "K/D", "FACEIT"];

/** One line of the dossier: a name, a picture of the number, the number. */
const Line = ({ label, value, className, children }: { label: string; value: string; className?: string; children: ReactNode }) => (
  <div className={className}><dt>{label}</dt><dd className="pic">{children}</dd><dd className="v">{value}</dd></div>
);

const Known = ({ p }: { p: Player }) => (
  <div className="cells">
    <section>
      <h4>Почему такая оценка{p.score !== null && <span>{p.score} из 100</span>}</h4>
      {p.show === "LOADING" && !p.steps.length && <ul className="why more"><li>Ждём ответа csst.at и CSRep</li></ul>}
      <ul className="why">{p.steps.map((s) => <li key={s.text} className={s.tone}>{s.text}{s.points && <b className="pts">+{s.points}</b>}</li>)}</ul>
      <ul className="why more">{p.facts.map((f) => <li key={f}>{f}</li>)}</ul>
    </section>
    <section>
      <h4>Цифры<span><i className="key" />уровень профи</span></h4>
      <dl>
        {p.scales.map((s) => (
          <Line key={s.label} label={s.label} value={s.text} className={s.marked ? "past" : undefined}>
            <i className="zone" style={{ left: `${s.zone[0]}%`, width: `${s.zone[1] - s.zone[0]}%` }} />
            {s.at !== null && <i className="at" style={{ left: `${s.at}%` }} />}
          </Line>
        ))}
        <div><dt>K/D</dt><dd className="say">убийств на смерть</dd><dd className="v">{p.kd}</dd></div>
      </dl>
    </section>
    <section>
      <h4>CSRep<span>из 100</span></h4>
      <dl>
        {p.parts.map((x) => (
          <Line key={x.label} label={x.label} value={x.value === null ? "–" : String(Math.round(x.value))} className={x.low ? "past" : undefined}>
            {x.value !== null && <i className="bar" style={{ width: `${Math.max(0, Math.min(100, x.value))}%` }} />}
          </Line>
        ))}
      </dl>
    </section>
  </div>
);

const Nameless = () => (
  <div className="cells two">
    <section>
      <h4>Почему его не видно</h4>
      <ul className="why"><li>Steam не назвал этого игрока</li><li>Так бывает с друзьями и с теми, кто в «Невидимке»</li></ul>
    </section>
    <section>
      <h4>Как его добавить</h4>
      <ol className="why">
        <li>Откройте таблицу счёта</li>
        <li>Нажмите на ник, которого нет в списке</li>
        <li>Откройте его профиль Steam, и через секунду он встанет сюда со всеми цифрами</li>
      </ol>
    </section>
  </div>
);

export const Dossier = ({ p, loud, pick }: { p: Player; loud: boolean; pick: (id: string) => void }) => (
  <div className={loud ? "in drawn" : "in"}>
    <header className="who">
      <h3>{p.name}</h3>
      <span className={`plate ${p.show}`} title={HINTS[p.show as keyof typeof HINTS]}><b className="tag">{p.word}</b></span>
      {p.tags.map((x) => <i key={x}>{x}</i>)}
      {p.mates.length > 0 && <p className="party" title="Друзья в Steam: скорее всего, играют вместе">с {p.mates.map((m) => <button key={m.id} type="button" onClick={() => pick(m.id)}>{m.name}</button>)}</p>}
      <nav>{p.links.map(([label, url]) => <a key={label} className="tab" href={url} target="_blank" rel="noopener noreferrer">{label}</a>)}</nav>
    </header>
    {p.show === "UNKNOWN" ? <Nameless /> : <Known p={p} />}
  </div>
);

export interface Picked {
  p: Player;
  at: number;
  /** The person picked them, rather than the page: worth a flourish. */
  loud: boolean;
  pick: (id: string) => void;
  step: (by: number) => void;
}

/** Which player's dossier is open. Nobody picked, or they are gone: `first`, the most suspicious one. */
export function usePicked(players: Player[], first = 0): Picked {
  const [id, pick] = useState<string | null>(null);
  const found = players.findIndex((p) => p.id === id), at = found < 0 ? first : found;
  const step = (by: number) => pick(players[(at + by + players.length) % players.length].id);
  const latest = useRef(step);
  latest.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (!by) return;
      e.preventDefault();
      latest.current(by);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return { p: players[at], at, loud: found >= 0, pick, step };
}

/** The map's name in characters with rings of text beside it, the list, a line for each player, and under it the picked one's dossier, as wide. */
export function Lobby({ b, picked }: { b: Board; picked: Picked }) {
  const card = useRef<HTMLElement>(null), { p, at, loud, pick } = picked, { join, onParty } = useParty(b.players);
  const open = (id: string) => {
    pick(id);
    // In a small window the dossier under the list is out of sight.
    if (matchMedia("(max-height: 600px), (max-width: 700px)").matches) card.current?.scrollIntoView({ behavior: still ? "auto" : "smooth" });
  };
  return (
    <main className="board">
      <header className="win banner">
        <Word className="mapart" word={b.map.toUpperCase()} />
        <div className="suns"><Rings /><Rings from={15} /><Rings from={26} /></div>
        <p><b>Игроки [{b.count}]</b><Clock /></p>
      </header>
      <section className="win list">
        <h2>лобби{b.mode && <em>{b.mode}</em>}<span>{b.sum}</span></h2>
        <div className="in">
          <div className="rows"><div className="cols" aria-hidden="true"><span className="first">Игрок</span>{COLUMNS.map((x) => <span key={x}>{x}</span>)}<span className="last">Подозрение</span><span className="last">Баллы</span></div>
            {b.players.map((x) => <Row key={x.id} p={x} picked={x.id === p.id} mate={p.mates.some((m) => m.id === x.id)} join={join(x.id)} onPick={open} onParty={onParty} />)}</div>
        </div>
      </section>
      <aside className={p.show === "VERY_HIGH" ? "win card bad" : "win card"} ref={card}>
        <h2>досье<span>[{at + 1}/{b.players.length}]</span></h2>
        <Dossier key={p.id} p={p} loud={loud} pick={pick} />
      </aside>
    </main>
  );
}

/** In place of the list when there is nobody to show; the past matches go under it. */
export function EmptyLobby({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <main className="board empty">
      <section className="win card">
        <h2>лобби</h2>
        <div className="in"><Rings /><Word className="emptyart" word="LOBBY" /><p>{text}</p>{children}</div>
      </section>
    </main>
  );
}
