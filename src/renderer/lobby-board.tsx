// The lobby as the Steam overlay's browser shows it (web.html): every player of the match with, first of all, CSRep's
// trust and its parts (statistical trust, account flags, anomalies, and which anomaly if any) and csst.at's aim, preaim,
// time to damage and K/D. Driven by the mouse: a click on a player opens their details.

import { memo, useMemo, useState } from "react";
import { faceitIdle } from "../shared/faceit-idle";
import type { AppState, CsrepSummary, CsstSummary, LobbyRow, MissingPlayers } from "../shared/types";
import { ClassBadge, mapName, SideEmblem } from "./brand";
import { metText } from "./parts";
import { PlayerRanks } from "./ranks";
import { anomalyText, csstLine, notableAnomalies, scoreTone } from "./site-facts";
import { CsrepSection, CsstSection } from "./sites";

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

const links = (steamId: string) => [
  ["CSRep", `https://csrep.gg/player/${steamId}`],
  ["csst", `https://csst.at/profile/${steamId}`],
  ["Leetify", `https://leetify.com/app/profile/${steamId}`],
  ["Steam", `https://steamcommunity.com/profiles/${steamId}`],
] as const;

const PlayerCard = memo(function PlayerCard({ r, s, open, onToggle }: { r: LobbyRow; s: AppState; open: boolean; onToggle: () => void }) {
  const reasons = r.reputation?.reasons ?? [];
  return (
    <section className={`pl${open ? " is-open" : ""}${r.isLocal ? " is-local" : ""}`}>
      <button type="button" className="pl-head" onClick={onToggle} aria-expanded={open}>
        <SideEmblem side={r.side} size={14} />
        <span className="pl-name">{r.name}{r.isLocal && <span className="pl-you"> (вы)</span>}</span>
        {r.friend && <span className="pl-flag tone-neutral">друг</span>}
        <PlayerRanks m={r.detail?.metrics} faceit={r.faceit} csst={r.csst} compact />
        {r.met && <span className="pl-met">{metText(r.met)}</span>}
        <span className="row-spacer" />
        {r.classification && r.classification !== "INSUFFICIENT_DATA" && <ClassBadge value={r.classification} compact />}
        <span className="pl-chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
      </button>
      <CsrepLine c={r.csrep} missing={csrepMissing(s, r)} />
      <CsstLine c={r.csst} />
      {open && (
        <div className="pl-more">
          {reasons.length > 0 && <ul className="pl-reasons">{reasons.slice(0, 4).map((t, i) => <li key={i}>{t}</li>)}</ul>}
          {r.csrep && (
            <>
              <div className="ov-sub-site">CSRep.GG</div>
              <CsrepSection c={r.csrep} />
              {(r.csrep.anomalies?.length ?? 0) > 0 && (
                <div className="pl-anoms">{r.csrep.anomalies!.map((a) => (
                  <span key={a.name} className={`pl-flag tone-${a.impact.toLowerCase() === "no" ? "neutral" : "bad"}`}>{anomalyText(a)}</span>
                ))}</div>
              )}
            </>
          )}
          {r.csst && (
            <>
              <div className="ov-sub-site">csst.at</div>
              <CsstSection c={r.csst} />
            </>
          )}
          {r.steamId && (
            <div className="pl-links">
              {links(r.steamId).map(([label, url]) => <a key={label} href={url} target="_blank" rel="noopener noreferrer">{label}</a>)}
            </div>
          )}
        </div>
      )}
    </section>
  );
});

export function LobbyBoard({ s }: { s: AppState }) {
  const [open, setOpen] = useState<number | null>(null);
  const teams = useMemo(() => {
    const ct = s.lobby.rows.filter((r) => r.side === "CT");
    const t = s.lobby.rows.filter((r) => r.side === "T");
    const other = s.lobby.rows.filter((r) => r.side !== "CT" && r.side !== "T");
    return ([["Спецназ", ct], ["Террористы", t], ["Игроки", other]] as const).filter(([, list]) => list.length > 0);
  }, [s.lobby.rows]);

  return (
    <div className="board">
      <header className="board-head">
        <strong>{mapName(s.match?.map) ?? "Лобби"}</strong>
        <span className="board-count">{s.lobby.rows.length ? `игроков: ${s.lobby.rows.length}` : ""}</span>
      </header>
      {s.match?.missing && <MissingLine missing={s.match.missing} />}
      {s.lobby.rows.length === 0 ? (
        <p className="board-msg">
          {s.game.rosterUnavailable
            ? "Community-сервер или оффлайн-матч: Steam не сообщает его игроков."
            : "Игроки появятся здесь, когда загрузится матч."}
        </p>
      ) : (
        teams.map(([label, list]) => (
          <div key={label} className="board-team">
            <div className="board-team-label">{label}</div>
            {list.map((r) => (
              <PlayerCard key={r.slot} r={r} s={s} open={open === r.slot} onToggle={() => setOpen(open === r.slot ? null : r.slot)} />
            ))}
          </div>
        ))
      )}
      <footer className="board-foot">Нажмите на игрока, чтобы открыть подробности · данные: CSRep.GG, csst.at, Leetify</footer>
    </div>
  );
}
