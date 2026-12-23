// Bundesweite gesetzliche Feiertage (ohne die der Länder), z. B. für Terminvorschläge.
const DAY = 86_400_000;

/** Ostersonntag (gregorianischer Kalender, Algorithmus nach Butcher). */
export function easter(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1));
}

export function isHoliday(d: Date): boolean {
  const md = `${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
  if (["1-1", "5-1", "10-3", "12-25", "12-26"].includes(md)) return true;
  const diff = Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - +easter(d.getUTCFullYear())) / DAY);
  return [-2, 1, 39, 50].includes(diff); // Karfreitag, Ostermontag, Himmelfahrt, Pfingstmontag
}
export const isWorkday = (d: Date) => d.getUTCDay() > 0 && d.getUTCDay() < 6 && !isHoliday(d);
