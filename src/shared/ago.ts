import { plural } from "./plural";

/** "3 дня назад", "4 месяца назад", "2 года назад" for a whole number of days. */
export function agoDays(days: number): string {
  if (days <= 0) return "сегодня";
  if (days === 1) return "вчера";
  if (days < 60) return `${days} ${plural(days, ["день", "дня", "дней"])} назад`;
  if (days < 365) return `${Math.round(days / 30)} ${plural(Math.round(days / 30), ["месяц", "месяца", "месяцев"])} назад`;
  const years = Math.floor(days / 365);
  return `${years} ${plural(years, ["год", "года", "лет"])} назад`;
}
