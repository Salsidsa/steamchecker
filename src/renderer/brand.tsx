// SteamChecker brand pieces (the app is a fork of CS2Clean, see README).

import type { ReputationTier } from "../shared/reputation-types";
import type { EvidenceClass, Side } from "../shared/types";

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <circle cx="14" cy="14" r="9.5" fill="none" stroke="currentColor" strokeWidth="2.6" />
      <path d="M21 21l7 7" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M14 7.5v4M14 16.5v4M7.5 14h4M16.5 14h4" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="14" cy="14" r="1.3" fill="var(--accent)" />
    </svg>
  );
}

export const LABELS: Record<EvidenceClass, string> = {
  NORMAL: "Норма",
  ELEVATED: "Повышенный",
  HIGH: "Высокий",
  VERY_HIGH: "Очень высокий",
  INSUFFICIENT_DATA: "Мало данных",
};

const HINTS: Record<EvidenceClass, string> = {
  NORMAL: "Цифры обычные, или сильные, но человек играет на FACEIT.",
  ELEVATED: "CSRep не доверяет игроку, хотя цифры обычные. Или цифры сильные, а про FACEIT пока ничего не известно.",
  HIGH: "Aim от 93 и быстрый TTD, а на FACEIT за две недели ни одного матча.",
  VERY_HIGH: "Сильные цифры без FACEIT, и CSRep тоже не доверяет, или цифры запредельные. Это статистика, а не доказательство читов.",
  INSUFFICIENT_DATA: "На csst.at и в Leetify нет цифр этого игрока.",
};

/** Names for the reputation tiers shown on the player cards. */
export const TIER_LABELS: Record<ReputationTier, string> = {
  TRUSTED: "Доверенный",
  NORMAL: "Норма",
  WATCH: "Присмотреться",
  SUSPICIOUS: "Подозрительный",
  VERY_SUSPICIOUS: "Очень подозрительный",
  BANNED: "Забанен",
  UNKNOWN: "Неизвестно",
};

export function ClassBadge({ value }: { value: EvidenceClass }) {
  return (
    <span className={`badge badge-${value.toLowerCase()}`} title={`${LABELS[value]}. ${HINTS[value]}`}>
      <span className="badge-dot" />
      {LABELS[value]}
    </span>
  );
}

export function SideEmblem({ side, size = 18 }: { side: Side | null; size?: number }) {
  if (side === "T")
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label="T" className="emblem">
        <path d="M12 1.5l9.5 10.5L12 22.5 2.5 12z" fill="var(--t)" />
        <path d="M12 6.5c1.8 2.4 3.6 4 3.6 6.4A3.6 3.6 0 0112 16.5a3.6 3.6 0 01-3.6-3.6c0-1.2.6-2.2 1.4-3 .1 1.2.8 2 1.7 2.2-.3-2 .1-4 .5-5.6z" fill="#1a1206" />
      </svg>
    );
  if (side === "CT")
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label="CT" className="emblem">
        <path d="M12 1.5l9 3.2v6.8c0 5.4-3.8 9.4-9 11-5.2-1.6-9-5.6-9-11V4.7z" fill="var(--ct)" />
        <path d="M7 9.5l5 3.5 5-3.5M7 13.5l5 3.5 5-3.5" fill="none" stroke="#08131f" strokeWidth="1.9" strokeLinejoin="round" />
      </svg>
    );
  return <span className="emblem-none" style={{ width: size, height: size }} />;
}

const MAPS: Record<string, string> = {
  de_mirage: "Mirage", de_dust2: "Dust II", de_inferno: "Inferno", de_nuke: "Nuke", de_ancient: "Ancient",
  de_anubis: "Anubis", de_vertigo: "Vertigo", de_overpass: "Overpass", de_train: "Train",
};

export const mapName = (m: string | null | undefined) =>
  m ? (MAPS[m] ?? m.replace(/^de_|^cs_/, "").replace(/(^|_)\w/g, (c) => c.replace("_", " ").toUpperCase())) : null;

const MODES: Record<string, string> = {
  premier: "Premier", competitive: "Соревновательный", wingman: "Напарники", scrimcomp2v2: "Напарники", casual: "Обычный", deathmatch: "Бой насмерть",
  warmup: "Разминка", live: "Идёт игра", intermission: "Перерыв", gameover: "Матч окончен",
};
/** The game's name for a mode or a phase, in Russian. */
export const modeName = (m: string | null | undefined) =>
  m ? MODES[m] ?? m.charAt(0).toUpperCase() + m.slice(1).replace(/_/g, " ") : null;

export const DISCLAIMER =
  "Данные об игроках берутся из публичного API Leetify, с csst.at (Premier, FACEIT, аккаунт Steam, а также статистика, если у Leetify нет профиля) и с CSRep.GG (trust score, баны, флаги, часы). Каждый показатель оценивается как низкий, средний или высокий по Data Library Leetify и статистике профессионалов: высокий — уровень медианного про-игрока (3670 elo) и выше, средний — примерно средний игрок FACEIT 7 уровня и выше. Игроки с приватным профилем показываются только по общей статистике; игроков без данных ни на одном сайте показать нельзя.";
