// What the person should know or do, above everything else in the window.

import { useState, type ReactNode } from "react";
import type { AppState } from "../../shared/types";
import { bridge } from "../bridge";

/**
 * Opens a site's Cloudflare check in a window of the app. The app never clicks "Verify you are human" by itself: the person does,
 * once, and the cookie is kept.
 */
export function VerifyButton({ host, children = "Проверка" }: { host: string; children?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      await bridge.verifySite(host);
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" className="tab" title={`Открыть проверку Cloudflare на ${host}`} disabled={busy} onClick={() => void verify()}>{busy ? "Ждём…" : children}</button>;
}

const Note = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="frame"><div className="in note-in"><p>{children}</p>{action}</div></div>
);

export function Notes({ s }: { s: AppState }) {
  const { update: u, leetify: { fallback } } = s;
  return (
    <div className="notes">
      {u.state === "ready" && (
        <Note action={<button type="button" className="tab" onClick={() => void bridge.installUpdate()}>Обновить сейчас</button>}>
          <b>Скачана версия {u.version ?? ""}.</b>{" "}
          {u.autoInstall ? "Установится сама, когда CS2 закрыта, а это окно свёрнуто или закрыто в трей."
            : "Программа установлена для всех пользователей, поэтому Windows спросит разрешение."}
        </Note>
      )}
      {s.sitesNeedingCheck.length > 0 && (
        <Note action={s.sitesNeedingCheck.map((h) => <VerifyButton key={h} host={h}>Проверка {h}</VerifyButton>)}>
          <b>{s.sitesNeedingCheck.join(", ")} просит подтвердить, что вы человек.</b> Нажмите кнопку и отметьте галочку в
          открывшемся окне, дальше данные загрузятся сами. Лучше сделать это до матча.
        </Note>
      )}
      {s.game.problem && <Note><b>{s.game.problem}</b></Note>}
      {s.game.hint && <Note>{s.game.hint}</Note>}
      {s.notice && <Note>{s.notice}</Note>}
      {s.lobby.error && <Note>{s.lobby.error}</Note>}
      {fallback.working === false && <Note><b>csst.at не отвечает.</b> Aim, TTD, Premier и FACEIT сейчас не загружаются. {fallback.reason}</Note>}
    </div>
  );
}
