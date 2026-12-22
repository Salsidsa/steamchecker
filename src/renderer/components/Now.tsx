// "Сейчас", the window's main panel: what the app is doing, over the map's name drawn in characters, and the address of the
// player list for Steam's overlay. Rings of text turn round a crosshair beside the address.

import { useEffect, useRef, useState } from "react";
import type { AppState } from "../../shared/types";
import { usePainter } from "../art/loop";
import { asciiWord, textRings } from "../art/text-art";
import { mapName, modeName } from "../brand";
import { useCopy } from "../copy-text";

const RINGS = "STEAMCHECKER · CSREP.GG · CSST.AT · LOBBY · ";

interface Doing {
  /** The small line on top. */
  eyebrow: string;
  /** What to do, when there is something; in a match the map's name in characters says enough. */
  title: string | null;
  line: string;
  /** Drawn in characters. */
  word: string;
}

function doing({ match, game, siren }: AppState): Doing {
  if (match) {
    const sounds = !siren.on ? "Сирена выключена." : siren.threshold === "very_high"
      ? "Сирена сработает, если найдётся очень подозрительный." : "Сирена сработает на подозрительных.";
    return { eyebrow: ["Матч идёт", modeName(match.mode)].filter(Boolean).join(", "), title: null,
      line: `Игроки уже в оверлее Steam. ${sounds}`, word: (mapName(match.map) ?? "Матч").toUpperCase() };
  }
  return game.running
    ? { eyebrow: "CS2 запущена", title: "Ждём матч", line: "Игроки появятся в оверлее, как только загрузится карта.", word: "LOBBY" }
    : { eyebrow: "Ждём CS2", title: "Запустите игру", line: "Дальше всё само: программа увидит матч и проверит игроков.", word: "CS2" };
}

export function Now({ s }: { s: AppState }) {
  const { result, copy } = useCopy(), url = s.webOverlayUrl, d = doing(s);
  const [how, setHow] = useState(false);
  const band = useRef<HTMLDivElement>(null), word = useRef(d.word);
  word.current = d.word;
  const rings = usePainter((c) => textRings(c, RINGS));
  const art = usePainter((c) => asciiWord(c, () => {
    const box = c.getBoundingClientRect(), b = band.current, r = rings.canvas.current?.getBoundingClientRect();
    return {
      word: word.current,
      band: { top: b?.offsetTop ?? 0, height: b?.offsetHeight ?? 0 },
      mark: r ? { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top, r: r.height * 0.14 } : null,
    };
  }));
  // A new word, or the band grew or shrank with the window: the picture is drawn again.
  useEffect(() => art.painter.current?.reshape(), [d.word, d.title, d.line, url, art.painter]);
  useEffect(() => {
    if (!how) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setHow(false);
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [how]);
  return (
    <section className="win now">
      <h2>сейчас<span>{s.game.running ? "cs2 запущена" : "cs2 закрыта"}</span></h2>
      <div className="in">
        <canvas className="ascii" ref={art.canvas} aria-hidden="true" />
        <div className="art" ref={band} />
        <div className="low">
          <div className="lowtext">
            <div className="say">
              <div className="eyebrow">{d.eyebrow}</div>
              {d.title && <h1>{d.title}</h1>}
              <p className={d.title ? undefined : "lead"}>{d.line}</p>
            </div>
            {url ? (
              <div className="addr">
                <input type="text" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Адрес для браузера Steam" title={url} />
                <button type="button" className="tab solid" onClick={() => void copy(url)}>{result === "copied" ? "Скопировано" : result === "failed" ? "Выделите сами" : "Копировать"}</button>
                <button type="button" className="tab how" aria-expanded={how} aria-controls="steps" title="Как открыть список в игре" onClick={() => setHow(!how)}>?</button>
                {how && (
                  <ol className="steps" id="steps">
                    <li>Shift+Tab, браузер Steam</li>
                    <li>Вставьте адрес один раз</li>
                    <li>Булавка, размер, прозрачность</li>
                    <li>Список останется на экране</li>
                  </ol>
                )}
              </div>
            ) : <p className="say-small">Страница для оверлея запускается…</p>}
          </div>
          <canvas className="rings" ref={rings.canvas} aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}
