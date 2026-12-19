import { useCopy } from "../copy-text";
import { Section, Sheet } from "./Panel";

/** The "Оверлей" tab: where the player list for the Steam overlay's browser is, and how to open it in the game. */
export function SteamOverlayView({ url }: { url: string | null }) {
  const { result, copy } = useCopy();
  return (
    <Sheet title="оверлей">
      <Section title="Адрес" note="Этот же список прямо в игре, в любом режиме экрана, и в полноэкранном растянутом 4:3 тоже. Его показывает браузер оверлея Steam.">
        {url ? (
          <div className="entry">
            <input type="text" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Адрес для браузера Steam" />
            <button type="button" className="tab" onClick={() => void copy(url)}>{result === "copied" ? "Скопировано" : result === "failed" ? "Не вышло, выделите сами" : "Копировать"}</button>
          </div>
        ) : <p>Страница запускается…</p>}
        <p className="say">Открывается только на этом компьютере и только читает данные программы.</p>
      </Section>
      <Section title="Как открыть">
        <ol className="why">
          <li>В игре нажмите Shift+Tab и откройте веб-браузер Steam</li>
          <li>Вставьте адрес и откройте его. Дальше браузер его помнит</li>
          <li>Нажмите булавку, задайте размер и прозрачность окна</li>
          <li>Закройте Shift+Tab: список останется в игре и будет обновляться сам</li>
        </ol>
      </Section>
    </Sheet>
  );
}
