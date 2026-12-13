/** The Russian form of a noun for a count: plural(1, ["бан", "бана", "банов"]) is "бан", 2 "бана", 5 "банов". */
export function plural(n: number, forms: readonly [string, string, string]): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}
