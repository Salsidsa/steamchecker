// SteamChecker brand pieces (the app is a fork of CS2Clean, see README).

import type { EvidenceClass } from "../shared/types";

export const LABELS: Record<EvidenceClass, string> = {
  NORMAL: "Норма",
  ELEVATED: "Повышенный",
  HIGH: "Высокий",
  VERY_HIGH: "Очень высокий",
  INSUFFICIENT_DATA: "Мало данных",
};

export const HINTS: Record<EvidenceClass, string> = {
  NORMAL: "Меньше 20 баллов: цифры обычные или сильные, но человек играл на FACEIT за последние 4 месяца.",
  ELEVATED: "От 20 баллов: цифры выше обычного, а на FACEIT больше 4 месяцев ни одного матча. Или CSRep не доверяет статистике. Или про FACEIT пока ничего не известно.",
  HIGH: "От 45 баллов: низкое доверие CSRep. Или сильные цифры, хотя бы одна красная на csst.at, а на FACEIT больше 4 месяцев ни одного матча.",
  VERY_HIGH: "От 70 баллов: сильные цифры без FACEIT, и CSRep тоже не доверяет, или цифры запредельные. Это статистика, а не доказательство читов.",
  INSUFFICIENT_DATA: "На csst.at и в Leetify нет цифр этого игрока.",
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
