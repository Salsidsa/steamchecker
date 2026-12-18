// csst.at on a player's card in the window (the lines under each name are in site-lines.tsx).

import { faceitIdle } from "../shared/faceit-idle";
import type { CsstSummary } from "../shared/types";
import { grouped } from "./site-facts";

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

/** csst.at on a player's card: Premier, FACEIT, the Steam account. */
export function CsstSection({ c }: { c: CsstSummary }) {
  return (
    <dl className="detail-kv-grid">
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
