import type { AppState, SirenThreshold, UpdateStatus } from "../../shared/types";
import { bridge } from "../bridge";
import { Choice, Panel, Setting, Switch } from "./Panel";

const THRESHOLDS: [SirenThreshold, string][] = [["very_high", "Очень высокий"], ["high", "И высокий"]];

export function SirenPanel({ siren }: { siren: AppState["siren"] }) {
  const volume = Math.round(siren.volume * 100);
  return (
    <Panel title="сирена" tag={siren.on ? "вкл" : "выкл"}>
      <Setting label="Сигнал в матче" hint="Один раз на каждого подозрительного"><Switch label="Сирена в матче" value={siren.on} onChange={(on) => void bridge.setSiren(on)} /></Setting>
      <Setting label="На кого"><Choice label="На кого срабатывает сирена" value={siren.threshold} options={THRESHOLDS} onChange={(v) => void bridge.setSirenThreshold(v)} /></Setting>
      <Setting label={`Громкость ${volume}%`}>
        <input type="range" min={0} max={100} step={2} value={volume} aria-label="Громкость сирены" onChange={(e) => void bridge.setSirenVolume(Number(e.target.value) / 100)} />
        <button type="button" className="tab" data-clicks="self" onClick={() => void bridge.testSiren()}>Проверить</button>
      </Setting>
      <Setting label="Кого пропускать" hint="Файл, один SteamID на строку"><button type="button" className="tab" onClick={() => void bridge.openSirenIgnoreList()}>Открыть файл</button></Setting>
    </Panel>
  );
}

export function ProgramPanel({ s }: { s: AppState }) {
  return (
    <Panel title="программа" className="strip">
      {s.startWithWindows !== null && (
        <Setting label="Запуск вместе с Windows" hint="Сразу в трее, без окна"><Switch label="Запускать вместе с Windows" value={s.startWithWindows} onChange={(on) => void bridge.setStartWithWindows(on)} /></Setting>
      )}
      {s.game.source === "steam" && (
        <Setting label="Открывать друзей Steam" hint="Найти друзей в матче"><Switch label="Открывать список друзей Steam" value={s.autoOpenFriendsList} onChange={(on) => void bridge.setAutoOpenFriendsList(on)} /></Setting>
      )}
    </Panel>
  );
}

/** The version and what updating is doing, with buttons to check now, install a downloaded version now, or see every release. */
export function Update({ version, u }: { version: string; u: UpdateStatus }) {
  const time = u.checkedAt ? new Date(u.checkedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : null;
  const text = {
    off: "обновляется только установленная программа",
    idle: "обновляется сама",
    checking: "проверяем обновления…",
    current: `последняя версия${time ? `, проверено в ${time}` : ""}`,
    downloading: `скачивается ${u.version ?? ""}${u.percent != null ? `: ${u.percent}%` : "…"}`,
    ready: `скачана ${u.version ?? "новая"}`,
    error: `не вышло проверить обновления: ${u.error ?? "причина неизвестна"}`,
  }[u.state];
  const busy = u.state === "off" || u.state === "checking" || u.state === "downloading";
  return (
    <div className="update">
      <p title={text}><b>SteamChecker {version}</b> <span>{text}</span></p>
      {u.state === "ready" ? <button type="button" className="tab" onClick={() => void bridge.installUpdate()}>Обновить</button>
        : <button type="button" className="tab" disabled={busy} onClick={() => void bridge.checkForUpdates()}>Проверить</button>}
      <button type="button" className="tab" onClick={() => void bridge.openReleases()}>Все версии</button>
    </div>
  );
}
