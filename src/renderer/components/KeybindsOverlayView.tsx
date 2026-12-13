import { useState } from "react";
import { AlertCircle, Check, Copy, Info, Keyboard, Layers, MonitorPlay, RotateCcw } from "lucide-react";
import { DEFAULT_HOTKEYS, hotkeyFromEvent, hotkeyProblem, type HotkeyName } from "../../shared/hotkeys";
import type { AppState } from "../../shared/types";
import { bridge } from "../bridge";

const HOTKEY_META: Array<{ which: HotkeyName; label: string; description: string }> = [
  {
    which: "lobby",
    label: "Закрепить список игроков",
    description: "Показать или скрыть список лобби в игре (без удержания TAB).",
  },
  {
    which: "detail",
    label: "Подозрительные игроки",
    description: "Подробные карточки игроков с высоким и очень высоким классом.",
  },
  {
    which: "cycle",
    label: "Следующая карточка",
    description: "Листать карточки всех игроков по одной вперёд.",
  },
  {
    which: "previous",
    label: "Предыдущая карточка",
    description: "Листать карточки игроков назад.",
  },
];

const SCALE_OPTIONS = [
  { label: "85%", value: 0.85 },
  { label: "100%", value: 1 },
  { label: "110%", value: 1.1 },
  { label: "125%", value: 1.25 },
];

export function KeybindsOverlayView({ s }: { s: AppState }) {
  const [hotkeyError, setHotkeyError] = useState<string | null>(null);

  const values: Record<HotkeyName, string> = {
    lobby: s.overlay.hotkey,
    detail: s.overlay.detailHotkey,
    cycle: s.overlay.cycleHotkey,
    previous: s.overlay.previousHotkey,
  };

  const anyModified = HOTKEY_META.some(({ which }) => values[which] !== DEFAULT_HOTKEYS[which]);

  const handleAssign = async (which: HotkeyName, hotkey: string) => {
    const problem = hotkeyProblem(hotkey);
    if (problem) {
      setHotkeyError(problem);
      return;
    }
    const ok = await bridge.setHotkey(which, hotkey);
    if (!ok) {
      setHotkeyError(`Не удалось назначить ${hotkey}: клавиша уже занята другим действием или программой.`);
    } else {
      setHotkeyError(null);
    }
  };

  const handleResetOne = async (which: HotkeyName) => {
    const ok = await bridge.setHotkey(which, DEFAULT_HOTKEYS[which]);
    if (!ok) {
      setHotkeyError(`Не удалось вернуть ${DEFAULT_HOTKEYS[which]}: эта клавиша занята другим действием.`);
    } else {
      setHotkeyError(null);
    }
  };

  const handleResetAll = async () => {
    setHotkeyError(null);
    await bridge.resetHotkeys();
  };

  return (
    <>
      <SteamOverlaySection url={s.webOverlayUrl} />

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Keyboard size={15} />
              <span>Горячие клавиши</span>
            </h2>
            <p className="panel-desc">
              {s.hotkeysEditable
                ? "Нажмите на клавишу и введите новое сочетание (Esc — отмена). Пока приложение запущено, эти клавиши перехватываются во всех программах. TAB не перехватывается: он только отслеживается."
                : "В этом режиме горячими клавишами управляет Overwolf."}
            </p>
          </div>

          {s.hotkeysEditable && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={!anyModified}
              onClick={() => void handleResetAll()}
              title="Вернуть все клавиши по умолчанию"
            >
              <RotateCcw size={13} />
              <span>Сбросить все</span>
            </button>
          )}
        </div>

        {hotkeyError && (
          <div className="banner error" style={{ marginBottom: 10 }}>
            <div className="banner-body">
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{hotkeyError}</span>
            </div>
            <button type="button" className="btn btn-xs btn-ghost" onClick={() => setHotkeyError(null)}>
              Закрыть
            </button>
          </div>
        )}

        <div className="hotkey-list">
          {HOTKEY_META.map(({ which, label, description }) => (
            <HotkeyRow
              key={which}
              label={label}
              description={description}
              value={values[which]}
              defaultValue={DEFAULT_HOTKEYS[which]}
              editable={s.hotkeysEditable}
              onAssign={(hk) => void handleAssign(which, hk)}
              onReset={() => void handleResetOne(which)}
            />
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Layers size={15} />
              <span>Оверлей</span>
            </h2>
            <p className="panel-desc">
              Как выглядит оверлей в игре, где он стоит и когда появляется.
            </p>
          </div>

          {s.overlay.mode === "window" && (
            <button
              type="button"
              className={`btn btn-sm ${s.overlay.visible ? "btn-primary" : ""}`}
              onClick={() => void bridge.toggleOverlay()}
            >
              <Layers size={13} />
              <span>{s.overlay.visible ? "Скрыть оверлей" : "Показать оверлей"}</span>
            </button>
          )}
        </div>

        {s.overlay.mode === "window" && (
          <>
            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-label">Показывать при зажатом TAB</div>
                <div className="setting-hint">
                  Пока в CS2 зажат TAB (таблица счёта), рядом появляется список игроков с данными csrep.gg и csst.at.
                  Отпустили — скрылся. Клавиша <kbd>{s.overlay.hotkey}</kbd> закрепляет список.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={s.overlay.showOnTab}
                className="switch"
                onClick={() => void bridge.setShowOnTab(!s.overlay.showOnTab)}
              >
                <span className="switch-thumb" />
              </button>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-label">Край экрана</div>
                <div className="setting-hint">Справа список не закрывает радар и таблицу счёта.</div>
              </div>
              <div className="segmented" role="group" aria-label="Край экрана">
                {(["left", "right"] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    className={`segmented-btn${s.overlay.side === side ? " active" : ""}`}
                    onClick={() => void bridge.setOverlaySide(side)}
                  >
                    {side === "left" ? "Слева" : "Справа"}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Непрозрачность</div>
            <div className="setting-hint">Насколько прозрачен фон оверлея.</div>
          </div>
          <div className="slider-wrap">
            <input
              className="slider"
              type="range"
              min={55}
              max={100}
              step={1}
              value={Math.round(s.overlay.opacity * 100)}
              onChange={(e) => void bridge.setOverlayOpacity(Number(e.target.value) / 100)}
            />
            <span className="slider-val">{Math.round(s.overlay.opacity * 100)}%</span>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Масштаб</div>
            <div className="setting-hint">Размер текста, значков и карточек в оверлее.</div>
          </div>
          <div className="segmented" role="group" aria-label="Масштаб оверлея">
            {SCALE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`segmented-btn${Math.abs(s.overlay.scale - opt.value) < 0.02 ? " active" : ""}`}
                onClick={() => void bridge.setOverlayScale(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Скрывать, когда начался матч</div>
            <div className="setting-hint">
              В разминке список показывается сам и скрывается, когда матч начался. Вернуть его можно клавишей{" "}
              <kbd>{s.overlay.hotkey}</kbd> или удержанием TAB.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={s.overlay.autoHideOnLive}
            className="switch"
            onClick={() => void bridge.setAutoHideOnLive(!s.overlay.autoHideOnLive)}
          >
            <span className="switch-thumb" />
          </button>
        </div>

        {s.overlay.mode === "window" && (
          <div className="banner info" style={{ marginTop: 12 }}>
            <div className="banner-body">
              <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                Оверлей виден поверх CS2, только если в настройках видео выбран режим{" "}
                <strong>«Полноэкранный в окне»</strong>. В обычном полноэкранном режиме игра рисуется поверх него.
              </span>
            </div>
          </div>
        )}
      </section>
    </>
  );
}

interface HotkeyRowProps {
  label: string;
  description: string;
  value: string;
  defaultValue: string;
  editable: boolean;
  onAssign: (hotkey: string) => void;
  onReset: () => void;
}

function HotkeyRow({ label, description, value, defaultValue, editable, onAssign, onReset }: HotkeyRowProps) {
  const [listening, setListening] = useState(false);
  const isModified = value !== defaultValue;

  const stop = () => {
    setListening(false);
    void bridge.pauseHotkeys(false);
  };

  return (
    <div className="hotkey-row">
      <div className="setting-info">
        <div className="setting-label">{label}</div>
        <div className="setting-hint">
          {description} По умолчанию: <kbd>{defaultValue}</kbd>
        </div>
      </div>

      <div className="hotkey-controls">
        {editable ? (
          <>
            <button
              type="button"
              className={`hotkey-btn${listening ? " listening" : ""}`}
              onClick={() => {
                if (listening) return stop();
                setListening(true);
                void bridge.pauseHotkeys(true);
              }}
              onBlur={() => listening && stop()}
              onKeyDown={(e) => {
                if (!listening) return;
                e.preventDefault();
                if (e.key === "Escape") return stop();
                const hotkey = hotkeyFromEvent(e);
                if (!hotkey) return;
                setListening(false);
                void bridge.pauseHotkeys(false);
                onAssign(hotkey);
              }}
              title="Нажмите, чтобы назначить другую клавишу"
            >
              {listening ? "Нажмите клавишу…" : <kbd>{value}</kbd>}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={!isModified}
              onClick={onReset}
              title={isModified ? `Вернуть ${defaultValue}` : "Уже по умолчанию"}
              aria-label={`Вернуть «${label}» на ${defaultValue}`}
            >
              <RotateCcw size={13} />
              <span>Сбросить</span>
            </button>
          </>
        ) : (
          <kbd>{value}</kbd>
        )}
      </div>
    </div>
  );
}

/**
 * The player list in Steam's own overlay, for CS2 in exclusive fullscreen (stretched 4:3, say), where no window can show
 * over the game: Steam's overlay browser opens the app's local page and pins it in the game.
 */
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
            В полноэкранном режиме CS2 (например, растянутое 4:3) обычный оверлей не виден. Тогда список игроков
            можно закрепить прямо в оверлее Steam — он рисуется в игре в любом режиме.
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
            Адрес открывается только на этом компьютере и только читает данные программы. F8 / F7 / F6 переключают вид и
            здесь.
          </p>
        </>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>Страница запускается…</p>
      )}
    </section>
  );
}
