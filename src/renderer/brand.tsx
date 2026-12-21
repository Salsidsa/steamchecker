// SteamChecker brand pieces (the app is a fork of CS2Clean, see README).

import type { ReputationTier } from "../shared/reputation-types";
import type { EvidenceClass } from "../shared/types";

export const LABELS: Record<EvidenceClass, string> = {
  NORMAL: "Норма",
  ELEVATED: "Повышенный",
  HIGH: "Высокий",
  VERY_HIGH: "Очень высокий",
  INSUFFICIENT_DATA: "Мало данных",
};

export const HINTS: Record<EvidenceClass, string> = {
  NORMAL: "Цифры обычные, или сильные, но человек играет на FACEIT.",
  ELEVATED: "Aim от 93 при обычном TTD, а на FACEIT за две недели ни одного матча. Или не доверяет только CSRep. Или про FACEIT пока ничего не известно.",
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
