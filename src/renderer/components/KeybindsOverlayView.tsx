import { useState } from "react";
import { Check, Copy, MonitorPlay } from "lucide-react";
import type { AppState } from "../../shared/types";

/** The "Оверлей Steam" tab: where the player list for the Steam overlay's browser is, and how to open it in the game. */
export function KeybindsOverlayView({ s }: { s: AppState }) {
  return <SteamOverlaySection url={s.webOverlayUrl} />;
}

function SteamOverlaySection({ url }: { url: string | null }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the address can still be selected by hand */
    }
  };
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            <MonitorPlay size={15} />
            <span>Оверлей Steam — для полноэкранного режима</span>
          </h2>
          <p className="panel-desc">
            Список всех игроков матча с данными CSRep и csst.at прямо в игре, в любом режиме экрана (и в
            полноэкранном растянутом 4:3): его показывает браузер оверлея Steam.
          </p>
        </div>
      </div>

      {url ? (
        <>
          <div className="row" style={{ marginTop: 4 }}>
            <div className="input-wrap">
              <input className="input" type="text" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Адрес для браузера Steam" />
            </div>
            <button type="button" className="btn btn-primary" onClick={() => void copy()}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? "Скопировано" : "Копировать"}</span>
            </button>
          </div>
          <ol className="small muted" style={{ margin: "10px 0 0", paddingLeft: 18, lineHeight: 1.6 }}>
            <li>В игре нажмите <kbd>Shift</kbd>+<kbd>Tab</kbd> и откройте <strong>веб-браузер</strong> Steam.</li>
            <li>Вставьте этот адрес в адресную строку и откройте.</li>
            <li>Нажмите значок <strong>булавки</strong> (закрепить), задайте размер, место и прозрачность окна.</li>
            <li>Закройте <kbd>Shift</kbd>+<kbd>Tab</kbd> — список останется в игре и будет обновляться сам.</li>
          </ol>
          <p className="xs dim" style={{ margin: "8px 0 0" }}>
            Адрес открывается только на этом компьютере и только читает данные программы. Управление мышью: нажмите на
            игрока, чтобы открыть подробности.
          </p>
        </>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>Страница запускается…</p>
      )}
    </section>
  );
}
