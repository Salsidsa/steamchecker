// What the person should know or do, above every tab.

import { useState, type ReactNode } from "react";
import type { AppState } from "../../shared/types";
import { bridge } from "../bridge";

/**
 * Opens a site's Cloudflare check in a window of the app. The app never clicks "Verify you are human" by itself: the person does,
 * once, and the cookie is kept.
 */
export function VerifyButtons({ hosts }: { hosts: string[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const verify = async (host: string) => {
    setBusy(host);
    try {
      await bridge.verifySite(host);
    } finally {
      setBusy(null);
    }
  };
  return hosts.map((h) => (
    <button key={h} type="button" className="tab" disabled={busy !== null} onClick={() => void verify(h)}>{busy === h ? "Ждём проверку…" : `Проверка ${h}`}</button>
  ));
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
        <Note action={<VerifyButtons hosts={s.sitesNeedingCheck} />}>
          <b>{s.sitesNeedingCheck.join(", ")} просит подтвердить, что вы человек.</b> Нажмите кнопку и отметьте галочку в
          открывшемся окне, дальше данные загрузятся сами. Лучше сделать это до матча.
        </Note>
      )}
      {s.game.problem && <Note><b>{s.game.problem}</b></Note>}
      {s.notice && <Note>{s.notice}</Note>}
      {s.lobby.error && <Note>{s.lobby.error}</Note>}
      {fallback.working === false && <Note><b>csst.at не отвечает.</b> Aim, TTD, Premier и FACEIT сейчас не загружаются. {fallback.reason}</Note>}
    </div>
  );
}
