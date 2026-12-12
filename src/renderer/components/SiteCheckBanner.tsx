import { useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { bridge } from "../bridge";

/**
 * Sites waiting for the person to pass Cloudflare's check, each with a button that opens the check in a window of the
 * app. The app never clicks "Verify you are human" by itself: the person does, once, and the cookie is kept.
 */
export function SiteCheckBanner({ hosts }: { hosts: string[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (hosts.length === 0) return null;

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
    <div className="banner warn">
      <div className="banner-body">
        <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          <strong>{hosts.join(", ")}</strong> просит подтвердить, что вы человек (проверка Cloudflare). Нажмите кнопку,
          отметьте галочку в открывшемся окне — после этого данные подгрузятся сами. Лучше сделать это до матча.
        </span>
      </div>
      <div className="row" style={{ marginTop: 8, gap: 8 }}>
        {hosts.map((h) => (
          <button key={h} type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void verify(h)}>
            {busy === h ? <Loader2 size={14} /> : <ShieldAlert size={14} />}
            <span>{busy === h ? "Ждём проверку…" : `Пройти проверку ${h}`}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
