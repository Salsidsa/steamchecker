import type { AppState } from "../../shared/types";
import { Vine } from "../board/Board";
import { mapName } from "../brand";
import { useCopy } from "../copy-text";

/** What the app is doing now, in a word or two and a line. */
function doing({ match, game }: AppState): [title: string, line: string] {
  if (match) return [mapName(match.map) ?? "матч", "Матч идёт, игроки в оверлее Steam"];
  return game.running ? ["ждём матч", "Игроки появятся в оверлее сами"] : ["ждём cs2", "Запустите игру, дальше всё само"];
}

/** The window's head: what is going on, and the way to the player list in the game. */
export function Gate({ s }: { s: AppState }) {
  const { result, copy } = useCopy(), [title, line] = doing(s), url = s.webOverlayUrl;
  return (
    <section className="frame gate">
      <div className="in">
        <div className="doing"><Vine seed={title.length} /><h1 className="corners">{title}</h1><p>{line}</p></div>
        <div>
          <h2>Список игроков в игре</h2>
          {url ? (
            <div className="entry">
              <input type="text" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Адрес для браузера Steam" />
              <button type="button" className="tab solid" onClick={() => void copy(url)}>{result === "copied" ? "Скопировано" : result === "failed" ? "Выделите сами" : "Копировать"}</button>
            </div>
          ) : <p className="say">Страница запускается…</p>}
          <ol>
            <li>В игре нажмите Shift+Tab и откройте браузер Steam</li>
            <li>Вставьте адрес, дальше браузер его помнит</li>
            <li>Нажмите булавку, задайте размер и прозрачность</li>
            <li>Закройте Shift+Tab, список останется на экране</li>
          </ol>
        </div>
      </div>
    </section>
  );
}
