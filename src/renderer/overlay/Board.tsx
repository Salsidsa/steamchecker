// The Steam-overlay page: the lobby on the left, the picked player's dossier on the right, driven by the mouse or the arrow keys.
// What it says is worked out in model.ts, its drawings in art.ts.
//
// It runs over a game, so motion is kept cheap: every picture is drawn once, and one slow timer only swaps or moves them. The timer
// stops when nobody looks (20 seconds without the mouse, or the page hidden).

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { AppState } from "../../shared/types";
import { dither, drawFall, drawGrid, FALL, inkOf, seedOf, streaks, vine } from "./art";
import { boardOf, type Board as BoardModel, type Player, type Stat } from "./model";

const RED = "#ff2b2b";
const BEAT_MS = 200, REST_MS = 20_000, SINK_PX = 4;
/** How far the red row's and the red name's streaks reach past them; overlay.css gives their canvases this much room. */
const ROW_ROOM = 44, NAME_ROOM = 46;
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A canvas drawn once, and again when its size or `of` (what it shows) changes. */
function Drawing({ className, of, draw }: { className?: string; of: string; draw: (c: HTMLCanvasElement) => void }) {
  const ref = useRef<HTMLCanvasElement>(null), latest = useRef(draw);
  latest.current = draw;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const sizes = new ResizeObserver(() => latest.current(c));
    sizes.observe(c);
    return () => sizes.disconnect();
  }, [of]);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}

/** The page's one timer: sinks the backdrop and steps through the red row's drawings (overlay.css picks one by data-f). */
function useBeat(page: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (still) return;
    let beat: number | undefined, rest: number | undefined, n = 0;
    const show = (frame: number) => {
      if (!page.current) return;
      page.current.dataset.f = String(frame);
      const fall = page.current.querySelector<HTMLElement>(".fall");
      if (fall) fall.style.transform = `translateY(${(n * SINK_PX) % FALL}px)`;
    };
    const sleep = () => {
      clearInterval(beat);
      beat = undefined;
      show(0);
    };
    const wake = () => {
      if (document.hidden) return;
      clearTimeout(rest);
      rest = window.setTimeout(sleep, REST_MS);
      beat ??= window.setInterval(() => show(++n % 4), BEAT_MS);
    };
    const seen = () => (document.hidden ? sleep() : wake());
    addEventListener("mousemove", wake, { passive: true });
    document.addEventListener("visibilitychange", seen);
    wake();
    return () => {
      clearInterval(beat);
      clearTimeout(rest);
      removeEventListener("mousemove", wake);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [page]);
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    <span className="when">
      {`[${two(now.getDate())}] [${two(now.getMonth() + 1)}] [${now.getFullYear()}]  ${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`}
    </span>
  );
}

function Vine({ seed }: { seed: number }) {
  const v = useMemo(() => vine(seed), [seed]);
  const half = (
    <>
      {v.stems.map((d, i) => <path key={i} d={d} fill="none" />)}
      {v.half.map((d, i) => <path key={i} d={d} />)}
    </>
  );
  return (
    <svg className="vine" viewBox="-182 0 364 84" aria-hidden="true">
      <g fill="#000" stroke="#fff" strokeWidth="1.1" strokeLinejoin="round">
        <g>{half}</g>
        <g transform="scale(-1 1)">{half}</g>
        {v.centre.map((d, i) => <path key={i} d={d} />)}
        <circle cy="42" r="5" />
        <circle cy="42" r="1.6" fill="#fff" />
      </g>
    </svg>
  );
}

/** Page, backdrop and the two bars around whatever is in the middle. */
function Page({ left, right, foot, children }: { left: string; right: string; foot: ReactNode; children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null);
  useBeat(page);
  return (
    <div className="page" ref={page} data-f="0">
      <Drawing className="grid" of="grid" draw={drawGrid} />
      <Drawing className="fall" of="fall" draw={drawFall} />
      <header className="frame bar">
        <div className="in"><span>◆ {left}</span><Clock /><span>{right}</span></div>
      </header>
      {children}
      <footer className="frame bar low"><div className="in">{foot}</div></footer>
    </div>
  );
}

function Value({ s }: { s: Stat }) {
  const unit = s.text?.endsWith(" мс") ? " мс" : "";
  return (
    <span className={s.marked ? "n hit" : "n"}>
      <span className="k">{s.label}</span>
      {s.text === null ? <i className="wait" title="Загружается" />
        : <span className="v">{unit ? s.text.slice(0, -unit.length) : s.text}{unit && <small>{unit}</small>}</span>}
    </span>
  );
}

const DENSE: Partial<Record<Player["show"], [number, number]>> = { HIGH: [0.95, 0.55], ELEVATED: [0.5, 0.12] };

function Row({ p, picked, onPick }: { p: Player; picked: boolean; onPick: (id: string) => void }) {
  const dense = DENSE[p.show];
  return (
    <button type="button" className={`row ${p.show}`} aria-pressed={picked} onClick={() => onPick(p.id)}>
      {p.show === "VERY_HIGH" && [0, 1, 2].map((i) => (
        <Drawing key={i} className={`sort sort-${i}`} of={p.id}
          draw={(c) => streaks(c, seedOf(p.id) + i * 99, () => [ROW_ROOM, c.clientHeight - ROW_ROOM], ROW_ROOM + 2, RED)} />
      ))}
      <span className="cols">
        <span className="fill">{dense && <Drawing of={p.show} draw={(c) => dither(c, ...dense)} />}</span>
        <span className="body">
          <span className="top">
            <span className="nm">{p.name}{p.tag && <i>{p.tag}</i>}</span>
            <span className="st"><b>{p.word}</b>{p.note && ` / ${p.note}`}</span>
          </span>
          {p.show === "UNKNOWN" ? <span className="st">Откройте его профиль из таблицы счёта, и он появится здесь</span>
            : <span className="stats">{p.stats.map((s) => <Value key={s.label} s={s} />)}</span>}
        </span>
      </span>
    </button>
  );
}

/** Streaks out of the name itself. A name on several lines has none to follow, so they come off its block. */
function drawName(c: HTMLCanvasElement, name: string, shake: number): void {
  const h2 = c.parentElement?.querySelector("h2");
  if (!h2) return;
  const style = getComputedStyle(h2), oneLine = h2.clientHeight < parseFloat(style.fontSize) * 1.6;
  const edge = oneLine ? inkOf(name, `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`, c.clientWidth, c.clientHeight, NAME_ROOM + h2.offsetTop + parseFloat(style.fontSize) * 0.78)
    : (x: number): [number, number] | null => (x < h2.offsetLeft || x > h2.offsetLeft + h2.clientWidth ? null : [NAME_ROOM + h2.offsetTop, NAME_ROOM + h2.offsetTop + h2.clientHeight]);
  streaks(c, seedOf(name) + shake * 31, edge, NAME_ROOM + 4, RED);
}

function NameStreaks({ name, loud }: { name: string; loud: boolean }) {
  const [shake, setShake] = useState(0);
  useEffect(() => {
    let n = 0, timer: number | undefined, gone = false;
    // The streaks follow the letters, so they wait for the typeface.
    void document.fonts.load("700 36px 'Cormorant Unicase'", name).catch(() => undefined).then(() => {
      if (gone) return;
      setShake(5);
      if (loud && !still) timer = window.setInterval(() => (setShake(++n === 5 ? 5 : n), n >= 5 && clearInterval(timer)), 70);
    });
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [name, loud]);
  return <Drawing of={`${name} ${shake}`} draw={(c) => drawName(c, name, shake % 5)} />;
}

function Known({ p }: { p: Player }) {
  return (
    <>
      <div className="parts">
        {p.parts.map((x) => <div key={x.label} className={x.low ? "low" : undefined}>{x.label}<b>{x.value === null ? "–" : Math.round(x.value)}</b></div>)}
      </div>
      <div className="rule" />
      <dl className="scales">
        {p.scales.map((s) => (
          <div key={s.label}>
            <dt>{s.label}</dt>
            <dd className="line">
              <i className="zone" style={{ left: `${s.zone[0]}%`, width: `${s.zone[1] - s.zone[0]}%` }} />
              {s.at !== null && <i className={s.marked ? "at past" : "at"} style={{ left: `${s.at}%` }} />}
            </dd>
            <dd className="v">{s.text}</dd>
          </div>
        ))}
        <div><dt>K/D</dt><dd className="note">штриховка: так играют профи</dd><dd className="v">{p.kd}</dd></div>
      </dl>
      <div className="rule" />
      <ul className="why">{p.steps.map((s) => <li key={s.text} className={s.tone}>{s.text}</li>)}</ul>
      <ul className="why more">{p.facts.map((f) => <li key={f}>{f}</li>)}</ul>
      <div className="go">
        {p.links.map(([label, url]) => <a key={label} className="tab" href={url} target="_blank" rel="noopener noreferrer">{label}</a>)}
      </div>
    </>
  );
}

const Nameless = () => (
  <>
    <ul className="why"><li>Steam не назвал этого игрока. Так бывает с друзьями и с теми, кто в «Невидимке».</li></ul>
    <div className="rule" />
    <ol className="why">
      <li>Откройте таблицу счёта</li>
      <li>Нажмите на ник, которого нет в списке</li>
      <li>Откройте его профиль Steam</li>
    </ol>
    <ul className="why more"><li>Через секунду он встанет на это место со всеми цифрами</li></ul>
  </>
);

function Dossier({ p, place, loud }: { p: Player; place: string; loud: boolean }) {
  const red = p.show === "VERY_HIGH";
  return (
    <div className={`in${red ? " bad" : ""}${loud ? " drawn" : ""}`}>
      <div className="head dim"><span>Досье</span><span>{place}</span></div>
      <Vine seed={seedOf(p.show === "UNKNOWN" ? "UNKNOWN" : p.name)} />
      <div className="rule" />
      <div className="who corners">
        {red && <NameStreaks name={p.name} loud={loud} />}
        <h2 className={p.show === "UNKNOWN" ? "dim" : undefined}>{p.name}</h2>
      </div>
      <p className="lab"><span className={p.show}>{p.word}</span></p>
      <div className="rule" />
      {p.show === "UNKNOWN" ? <Nameless /> : <Known p={p} />}
    </div>
  );
}

function Lobby({ b }: { b: BoardModel }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { players } = b;
  // Nobody picked, or they are gone: the first one, who is the most suspicious.
  const found = players.findIndex((p) => p.id === picked), at = Math.max(0, found), p = players[at];
  const card = useRef<HTMLElement>(null);
  const pick = (id: string) => {
    setPicked(id);
    // In a narrow window the dossier is under the list, out of sight.
    if (matchMedia("(max-width: 900px)").matches) card.current?.scrollIntoView({ behavior: still ? "auto" : "smooth" });
  };
  const step = (d: number) => setPicked(players[(at + d + players.length) % players.length].id);
  const latest = useRef(step);
  latest.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      latest.current(d);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  return (
    <Page left={b.map} right={`Игроки [${b.count}]`}
      foot={<><button type="button" className="tab" onClick={() => step(-1)}>&lt; Пред</button><p>{b.hint}</p><button type="button" className="tab" onClick={() => step(1)}>След &gt;</button></>}>
      <main>
        <section className="frame list">
          <div className="in">
            <div className="title"><p className="dim">{b.mode}</p><h1 className="corners">лобби</h1><p>{b.sum}</p></div>
            <div className="rule" />
            <div className="rows">{players.map((x) => <Row key={x.id} p={x} picked={x.id === p.id} onPick={pick} />)}</div>
            <p className="legend"><mark className="red">Красный</mark>: очень высокий, только по csst.at и CSRep. <mark>Белым</mark> отмечено, что насторожило.</p>
          </div>
        </section>
        <aside className="frame card" ref={card}><Dossier key={p.id} p={p} place={`[${at + 1}/${players.length}]`} loud={found >= 0} /></aside>
      </main>
    </Page>
  );
}

/** Nothing to list: no match, or no app to ask. */
function Empty({ left, text, hint }: { left: string; text: string; hint: string }) {
  return (
    <Page left={left} right="" foot={<p>{hint}</p>}>
      <main className="empty">
        <section className="frame card"><div className="in"><Vine seed={404} /><h1 className="corners">лобби</h1><p>{text}</p></div></section>
      </main>
    </Page>
  );
}

export function Board({ s }: { s: AppState | null }) {
  const b = useMemo(() => s && boardOf(s), [s]);
  if (!b) return <Empty left="SteamChecker" text="Подключаемся к программе…" hint="SteamChecker должен быть запущен" />;
  return b.players.length ? <Lobby b={b} /> : <Empty left={b.map} text={b.empty} hint={b.hint} />;
}
