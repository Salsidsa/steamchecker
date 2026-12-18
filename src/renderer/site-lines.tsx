// CSRep's and csst.at's numbers as lines under a player in the app's window, and how many players Steam left out.

import { faceitIdle } from "../shared/faceit-idle";
import type { AppState, CsrepSummary, CsstSummary, LobbyRow, MissingPlayers } from "../shared/types";
import { anomalyText, csstLine, notableAnomalies, scoreTone } from "./site-facts";

const CSREP_HOST = "csrep.gg";

/** CSRep's line: the trust score, its three parts, and the anomalies that found something. */
export function CsrepLine({ c, missing }: { c: CsrepSummary | null | undefined; missing: string }) {
  if (!c) return <div className="pl-line"><span className="pl-src">CSRep</span><span className="pl-missing">{missing}</span></div>;
  const parts: [string, number | null | undefined][] = [["Стат.", c.statisticalTrust], ["Флаги", c.accountFlagsScore], ["Аном.", c.anomaliesScore]];
  const notable = notableAnomalies(c.anomalies);
  return (
    <div className="pl-line">
      <span className="pl-src">CSRep</span>
      <span className={`pl-trust tone-${scoreTone(c.trustScore)}`} title="Trust Score на CSRep.GG (100% — ничего подозрительного)">
        {c.trustScore == null ? "–" : `${Math.round(c.trustScore)}%`}
      </span>
      {parts.map(([label, v]) => (
        <span key={label} className={`pl-stat tone-${scoreTone(v)}`}>
          <span className="pl-k">{label}</span> {v == null ? "–" : Math.round(v)}
        </span>
      ))}
      {c.bansCount > 0 && <span className="pl-flag tone-bad">Баны: {c.bansCount}</span>}
      {notable.map((a) => <span key={a.name} className="pl-flag tone-bad">{anomalyText(a)}</span>)}
    </div>
  );
}

/** csst.at's line: aim, preaim, time to damage, K/D, and a red mark for a FACEIT account idle a year or more. */
export function CsstLine({ c }: { c: CsstSummary | null | undefined }) {
  if (!c) return <div className="pl-line"><span className="pl-src">csst</span><span className="pl-missing">нет данных</span></div>;
  const idle = faceitIdle(c.faceitLastMatch);
  return (
    <div className="pl-line">
      <span className="pl-src">csst</span>
      {csstLine(c).map((x) => (
        <span key={x.label} className="pl-stat"><span className="pl-k">{x.label}</span> {x.value}</span>
      ))}
      {idle && <span className="pl-flag tone-bad" title="Давно не играл на FACEIT: так выглядят купленные и «оживлённые» аккаунты">FACEIT: последний матч {idle.text}</span>}
    </div>
  );
}

/** How many players Steam left out, and how to get them on the list. */
export function MissingLine({ missing }: { missing: MissingPlayers }) {
  return (
    <p className="missing">
      <strong>Не видно {missing.count} из {missing.of}.</strong> Steam не передаёт друзей и тех, кто в «Невидимке». Откройте
      профиль игрока в оверлее Steam, и он появится здесь сам.
    </p>
  );
}

/** Why a player has no CSRep data, in a few words. */
export function csrepMissing(s: AppState, r?: LobbyRow): string {
  if (r?.status === "loading") return "загружается…";
  if (!s.csrep.enabled) return "выключен";
  if (s.sitesNeedingCheck.includes(CSREP_HOST)) return "нет доступа: нужна проверка Cloudflare";
  if (s.csrep.busy) return "в очереди: сайт отдаёт не всех сразу";
  return "нет данных";
}
