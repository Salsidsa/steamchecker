// CSRep.GG and csst.at on a player's card: the two sections of details (the lines under each name are in lobby-board.tsx).

import { faceitIdle } from "../shared/faceit-idle";
import type { CsrepSummary, CsstSummary } from "../shared/types";
import { grouped, hoursText } from "./site-facts";

const show = (v: number | null | undefined, digits = 0, unit = ""): string =>
  v == null ? "–" : `${digits ? v.toFixed(digits) : grouped(v)}${unit}`;

const date = (iso: string | null | undefined): string => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("ru-RU") : "–";
};

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className={tone ? `tone-${tone}` : undefined}>{value}</dd>
    </>
  );
}

/** CSRep.GG on a player's card: trust and its parts, bans, flags, hours, and the stats CSRep shows. */
export function CsrepSection({ c, className = "ov-facts" }: { c: CsrepSummary; className?: string }) {
  return (
    <dl className={className}>
      <Row label="CSRep Trust Score" value={c.trustScore === null ? "–" : `${Math.round(c.trustScore)}%`} />
      {c.statisticalTrust != null && <Row label="Статистическое доверие" value={show(c.statisticalTrust)} />}
      {c.accountFlagsScore != null && <Row label="Флаги аккаунта (балл)" value={show(c.accountFlagsScore)} />}
      {c.anomaliesScore != null && <Row label="Аномалии (балл)" value={show(c.anomaliesScore)} />}
      <Row label="Баны" value={String(c.bansCount)} tone={c.bansCount > 0 ? "bad" : undefined} />
      <Row label="Флаги" value={String(c.flagsCount)} tone={c.flagsCount > 0 ? "warn" : undefined} />
      <Row label="Часы в CS2" value={c.cs2Hours === null ? "–" : hoursText(c.cs2Hours)} />
      {c.inventoryUsd !== null && <Row label="Инвентарь" value={`$${grouped(c.inventoryUsd)}`} />}
      {c.kdRatio != null && <Row label="K/D" value={show(c.kdRatio, 2)} />}
      {c.adr != null && <Row label="ADR" value={show(c.adr, 1)} />}
      {c.hltvRating != null && <Row label="HLTV Rating" value={show(c.hltvRating, 2)} />}
    </dl>
  );
}

/** csst.at on a player's card: Premier, FACEIT, the Steam account. */
export function CsstSection({ c, className = "ov-facts" }: { c: CsstSummary; className?: string }) {
  return (
    <dl className={className}>
      <Row label="Premier сейчас / пик" value={`${show(c.premier)} / ${show(c.premierPeak)}`} />
      <Row label="FACEIT Elo (уровень)" value={c.faceitElo === null ? "–" : `${grouped(c.faceitElo)}${c.faceitLevel ? ` (${c.faceitLevel})` : ""}`} />
      {c.faceitMatches !== null && <Row label="FACEIT матчи / винрейт" value={`${show(c.faceitMatches)} / ${show(c.faceitWinrate, 1, "%")}`} />}
      {c.faceitKd !== null && <Row label="FACEIT K/D · HS · ADR" value={`${show(c.faceitKd, 2)} · ${show(c.faceitHsPct, 0, "%")} · ${show(c.faceitAdr, 1)}`} />}
      {c.faceitLastMatch && (
        <Row label="Последний матч FACEIT" value={date(c.faceitLastMatch)} tone={faceitIdle(c.faceitLastMatch) ? "bad" : undefined} />
      )}
      <Row label="Аккаунт Steam создан" value={date(c.steamCreatedAt)} />
      {c.xpLevel !== null && <Row label="Уровень XP" value={String(c.xpLevel)} />}
      {c.commendations !== null && <Row label="Похвалы" value={grouped(c.commendations)} />}
      {c.country && <Row label="Страна" value={c.country} />}
    </dl>
  );
}
