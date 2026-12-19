import type { AppState, SirenThreshold, UpdateStatus } from "../../shared/types";
import { bridge } from "../bridge";
import { VerifyButtons } from "./Notes";
import { Choice, Section, Setting, Sheet, Switch } from "./Panel";

const THRESHOLDS: [SirenThreshold, string][] = [["very_high", "Очень высокий"], ["high", "И высокий"]];

export function SettingsView({ s }: { s: AppState }) {
  const volume = Math.round(s.siren.volume * 100);
  return (
    <Sheet title="настройки">
      <Section title="Сирена">
        <Setting label="Сигнал в матче" hint="Один раз на каждого подозрительного игрока"><Switch label="Сирена в матче" value={s.siren.on} onChange={(on) => void bridge.setSiren(on)} /></Setting>
        <Setting label="На кого"><Choice label="На кого срабатывает сирена" value={s.siren.threshold} options={THRESHOLDS} onChange={(v) => void bridge.setSirenThreshold(v)} /></Setting>
        <Setting label={`Громкость ${volume}%`}>
          <input type="range" min={0} max={100} step={2} value={volume} aria-label="Громкость сирены" onChange={(e) => void bridge.setSirenVolume(Number(e.target.value) / 100)} />
          <button type="button" className="tab" onClick={() => void bridge.testSiren()}>Проверить</button>
        </Setting>
        <Setting label="Исключения" hint="Игроки из этого файла сирену не включают, один SteamID на строку"><button type="button" className="tab" onClick={() => void bridge.openSirenIgnoreList()}>Открыть файл</button></Setting>
      </Section>

      <Section title="Сайты">
        <Setting label="Проверять на CSRep" hint="Доверие, аномалии и часы в CS2"><Switch label="Проверять игроков на CSRep" value={s.csrep.enabled} onChange={(on) => void bridge.setCsrepEnabled(on)} /></Setting>
        <Setting label="Проверка Cloudflare" hint={s.sitesNeedingCheck.length ? `Ждут проверку: ${s.sitesNeedingCheck.join(", ")}` : "Сейчас не нужна, сайты пускают"}>
          <VerifyButtons hosts={["csrep.gg", "csst.at"]} />
        </Setting>
      </Section>

      {(s.startWithWindows !== null || s.game.source === "steam") && (
        <Section title="Система">
          {s.startWithWindows !== null && (
            <Setting label="Запускать вместе с Windows" hint="Сразу в трее, без окна"><Switch label="Запускать вместе с Windows" value={s.startWithWindows} onChange={(on) => void bridge.setStartWithWindows(on)} /></Setting>
          )}
          {s.game.source === "steam" && (
            <Setting label="Открывать список друзей Steam" hint="Помогает найти друзей в матче, нужен отладочный порт Steam"><Switch label="Открывать список друзей Steam" value={s.autoOpenFriendsList} onChange={(on) => void bridge.setAutoOpenFriendsList(on)} /></Setting>
          )}
        </Section>
      )}

      <Section title="О программе" note={`SteamChecker ${s.version}, форк CS2Clean (AGPL-3.0). Данные: Leetify, CSRep.GG, csst.at.`}>
        <Update u={s.update} />
      </Section>
    </Sheet>
  );
}

/** What updating is doing, and buttons to check now, install a downloaded version now, or see every release. */
function Update({ u }: { u: UpdateStatus }) {
  const time = u.checkedAt ? new Date(u.checkedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : null;
  const text = {
    off: "Обновляется только установленная программа",
    idle: "Обновления проверяются сами",
    checking: "Проверяем обновления…",
    current: `Последняя версия${time ? `, проверено в ${time}` : ""}`,
    downloading: `Скачивается ${u.version ?? ""}${u.percent != null ? `: ${u.percent}%` : "…"}`,
    ready: `Версия ${u.version ?? ""} скачана`,
    error: `Не вышло проверить: ${u.error ?? "причина неизвестна"}`,
  }[u.state];
  const busy = u.state === "off" || u.state === "checking" || u.state === "downloading";
  return (
    <Setting label="Обновления" hint={text}>
      {u.state === "ready" ? <button type="button" className="tab" onClick={() => void bridge.installUpdate()}>Обновить сейчас</button>
        : <button type="button" className="tab" disabled={busy} onClick={() => void bridge.checkForUpdates()}>Проверить</button>}
      <button type="button" className="tab" onClick={() => void bridge.openReleases()}>Все версии</button>
    </Setting>
  );
}
