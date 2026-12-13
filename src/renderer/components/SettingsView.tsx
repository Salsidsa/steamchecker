import { useState } from "react";
import {
  Bell,
  FileText,
  Loader2,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sun,
  Volume2,
} from "lucide-react";
import type { AppState, SirenThreshold, UpdateStatus } from "../../shared/types";
import { bridge } from "../bridge";
import { THEME_PRESETS, type ThemeMode, type ThemePresetId, type ThemeState } from "../theme";

interface SettingsViewProps {
  s: AppState;
  theme: ThemeState;
}

export function SettingsView({ s, theme }: SettingsViewProps) {
  const activePreset = THEME_PRESETS[theme.preset];
  const effectiveAccent = theme.customAccent ?? activePreset.accent;

  return (
    <>
      <SitesSection s={s} />

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Palette size={15} />
              <span>Внешний вид</span>
            </h2>
            <p className="panel-desc">Тема окна приложения, акцентный цвет и плотность интерфейса.</p>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Цветовая схема</div>
            <div className="setting-hint">Тёмная, светлая или как в системе.</div>
          </div>
          <div className="segmented" role="group" aria-label="Цветовая схема">
            {(
              [
                { id: "dark", label: "Тёмная", icon: Moon },
                { id: "light", label: "Светлая", icon: Sun },
                { id: "system", label: "Системная", icon: Monitor },
              ] as Array<{ id: ThemeMode; label: string; icon: typeof Moon }>
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`segmented-btn${theme.mode === id ? " active" : ""}`}
                onClick={() => theme.setMode(id)}
              >
                <Icon size={13} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="setting-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
          <div className="setting-info">
            <div className="setting-label">Палитра</div>
            <div className="setting-hint">Цвета фона и акцента.</div>
          </div>
          <div className="preset-grid">
            {(Object.keys(THEME_PRESETS) as ThemePresetId[]).map((id) => {
              const p = THEME_PRESETS[id];
              const isSelected = theme.preset === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={`preset-card${isSelected ? " active" : ""}`}
                  onClick={() => theme.setPreset(id)}
                >
                  <span className="preset-swatch" style={{ background: p.accent }} />
                  <span className="preset-name">{p.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Свой акцентный цвет</div>
            <div className="setting-hint">Заменяет акцентный цвет выбранной палитры.</div>
          </div>
          <div className="row">
            <input
              type="color"
              value={effectiveAccent}
              onChange={(e) => theme.setCustomAccent(e.target.value)}
              aria-label="Свой акцентный цвет"
              style={{ width: 34, height: 28, padding: 2, borderRadius: 6, border: "1px solid var(--theme-border-strong)", background: "var(--theme-bg-base)", cursor: "pointer" }}
            />
            <span className="xs muted tabular-nums" style={{ fontFamily: "ui-monospace, monospace" }}>
              {effectiveAccent.toUpperCase()}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!theme.customAccent}
              onClick={() => theme.setCustomAccent(null)}
              title="Вернуть цвет палитры"
            >
              <RotateCcw size={13} />
              <span>Сбросить</span>
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Плотность</div>
            <div className="setting-hint">«Компактно» уменьшает отступы в списке игроков и настройках.</div>
          </div>
          <div className="segmented" role="group" aria-label="Плотность">
            <button
              type="button"
              className={`segmented-btn${theme.density === "comfortable" ? " active" : ""}`}
              onClick={() => theme.setDensity("comfortable")}
            >
              Просторно
            </button>
            <button
              type="button"
              className={`segmented-btn${theme.density === "compact" ? " active" : ""}`}
              onClick={() => theme.setDensity("compact")}
            >
              Компактно
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Bell size={15} />
              <span>Сирена</span>
            </h2>
            <p className="panel-desc">Звуковой сигнал, когда в матче найден подозрительный игрок.</p>
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => void bridge.testSiren()}>
              <Volume2 size={13} />
              <span>Проверить звук</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              title="Игроки из siren-ignore.txt никогда не включают сирену (один SteamID на строку)"
              onClick={() => void bridge.openSirenIgnoreList()}
            >
              <FileText size={13} />
              <span>Список исключений</span>
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Сирена в матче</div>
            <div className="setting-hint">Короткий двухтональный сигнал, один раз на каждого подозрительного игрока за матч.</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={s.overlay.siren}
            className="switch"
            onClick={() => void bridge.setSiren(!s.overlay.siren)}
          >
            <span className="switch-thumb" />
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Громкость</div>
            <div className="setting-hint">Для сигналов в матче и для кнопки проверки.</div>
          </div>
          <div className="slider-wrap">
            <input
              className="slider"
              type="range"
              min={0}
              max={100}
              step={2}
              value={Math.round(s.overlay.sirenVolume * 100)}
              onChange={(e) => void bridge.setSirenVolume(Number(e.target.value) / 100)}
            />
            <span className="slider-val">{Math.round(s.overlay.sirenVolume * 100)}%</span>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-label">Порог</div>
            <div className="setting-hint">На какие классы игроков срабатывает сирена.</div>
          </div>
          <div className="segmented" role="group" aria-label="Порог сирены">
            {(
              [
                { id: "high", label: "Высокий и очень высокий" },
                { id: "very_high", label: "Только очень высокий" },
              ] as Array<{ id: SirenThreshold; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`segmented-btn${s.overlay.sirenThreshold === opt.id ? " active" : ""}`}
                onClick={() => void bridge.setSirenThreshold(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {(s.startWithWindows !== null || s.game.source === "steam") && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Система и Steam</h2>
              <p className="panel-desc">Автозапуск и поиск игроков матча.</p>
            </div>
          </div>

          {s.startWithWindows !== null && (
            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-label">Запускать вместе с Windows</div>
                <div className="setting-hint">При входе в систему программа запускается в трее, без окна.</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={s.startWithWindows}
                className="switch"
                onClick={() => void bridge.setStartWithWindows(!s.startWithWindows)}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          )}

          {s.game.source === "steam" && (
            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-label">Открывать список друзей Steam</div>
                <div className="setting-hint">
                  Открывает закрытый список друзей Steam, чтобы найти друзей в вашем матче (нужен отладочный порт
                  Steam).
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={s.autoOpenFriendsList}
                className="switch"
                onClick={() => void bridge.setAutoOpenFriendsList(!s.autoOpenFriendsList)}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          )}
        </section>
      )}

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">О программе</h2>
            <p className="panel-desc">
              SteamChecker <strong className="tabular-nums">{s.version}</strong> — форк CS2Clean (AGPL-3.0). Данные:
              Leetify, CSRep.GG, csst.at.
            </p>
          </div>
        </div>
        <UpdateRow u={s.update} />
      </section>
    </>
  );
}

/** csrep.gg and csst.at: CSRep on or off, and passing a site's Cloudflare check by hand (best done before a match). */
function SitesSection({ s }: { s: AppState }) {
  const [busy, setBusy] = useState<string | null>(null);
  const verify = async (host: string) => {
    if (busy) return;
    setBusy(host);
    try {
      await bridge.verifySite(host);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            <ShieldCheck size={15} />
            <span>Сайты: csrep.gg и csst.at</span>
          </h2>
          <p className="panel-desc">
            Оба сайта закрыты Cloudflare и открываются во встроенном браузере программы. Если сайт просит
            подтвердить, что вы человек, нажмите кнопку ниже и отметьте галочку сами. С некоторых сетей (мобильный
            интернет, VPN) csrep.gg может не пропускать программу даже после этого.
          </p>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">Проверять игроков на CSRep.GG</div>
          <div className="setting-hint">Trust score, баны, флаги и часы в CS2 для каждого игрока матча.</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={s.csrep.enabled}
          className="switch"
          onClick={() => void bridge.setCsrepEnabled(!s.csrep.enabled)}
        >
          <span className="switch-thumb" />
        </button>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">Проверка Cloudflare</div>
          <div className="setting-hint">
            {s.sitesNeedingCheck.length > 0
              ? `Ждут проверку: ${s.sitesNeedingCheck.join(", ")}.`
              : "Сейчас сайты отвечают. Пройти проверку заранее можно здесь."}
          </div>
        </div>
        <div className="row">
          {["csrep.gg", "csst.at"].map((host) => (
            <button key={host} type="button" className={`btn btn-sm${s.sitesNeedingCheck.includes(host) ? " btn-primary" : ""}`}
              disabled={busy !== null} onClick={() => void verify(host)}>
              {busy === host ? <Loader2 size={13} /> : <ShieldCheck size={13} />}
              <span>{host}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** What updating is doing, and buttons to check now, install a downloaded version now, or see every release. */
function UpdateRow({ u }: { u: UpdateStatus }) {
  const time = u.checkedAt ? new Date(u.checkedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : null;
  const text = {
    off: "Автообновление работает только в установленной программе.",
    idle: "Обновления проверяются автоматически.",
    checking: "Проверяю обновления…",
    current: `Установлена последняя версия${time ? ` (проверено в ${time})` : ""}.`,
    downloading: `Скачивается версия ${u.version ?? ""}${u.percent != null ? `: ${u.percent}%` : "…"}`,
    ready: u.autoInstall
      ? `Версия ${u.version ?? ""} скачана. Установится сама, когда CS2 будет закрыт, а окно — свёрнуто или закрыто в трей.`
      : `Версия ${u.version ?? ""} скачана. Программа установлена для всех пользователей: нажмите «Обновить сейчас», Windows спросит разрешение.`,
    error: `Не удалось проверить обновления: ${u.error ?? "неизвестная ошибка"}.`,
  }[u.state];
  const canCheck = u.state !== "off" && u.state !== "checking" && u.state !== "downloading" && u.state !== "ready";
  return (
    <div className="row" style={{ marginTop: 6, gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      <span className="small muted" style={{ flex: "1 1 260px" }}>{text}</span>
      {u.state === "ready" ? (
        <button type="button" className="btn btn-sm btn-primary" onClick={() => void bridge.installUpdate()}>
          Обновить сейчас
        </button>
      ) : (
        <button type="button" className="btn btn-sm" disabled={!canCheck} onClick={() => void bridge.checkForUpdates()}>
          {u.state === "checking" ? <Loader2 size={13} /> : <RotateCcw size={13} />}
          <span>Проверить обновления</span>
        </button>
      )}
      <button type="button" className="btn btn-sm" onClick={() => void bridge.openReleases()}>
        <FileText size={13} />
        <span>Все версии</span>
      </button>
    </div>
  );
}
