// Jahresverbrauch eines Zählers aus beliebigen Ablesetagen: Stand am 1.1. und am 1.1. des Folgejahres, dazwischen anteilig
// nach Tagen gerechnet. Nur für Vergleiche und Auffälligkeiten, nicht für die Abrechnung (die rechnet nach HeizkostenV).

const DAY = 86_400_000;
const TOL = 45 * DAY; // so weit darf die erste bzw. letzte Ablesung vom Jahreswechsel entfernt sein

export type Reading = { date: Date; value: number };

/** null = Jahr nicht belegt oder Zähler lief rückwärts (Tausch, Tippfehler). */
export function yearUsage(readings: Reading[], year: number): number | null {
  const r = [...readings].sort((a, b) => +a.date - +b.date);
  const from = Date.UTC(year, 0, 1);
  const to = Date.UTC(year + 1, 0, 1);
  if (r.length < 2 || +r[0].date > from + TOL || +r[r.length - 1].date < to - TOL) return null;
  const at = (t: number) => {
    const after = r.findIndex((x) => +x.date >= t);
    if (after === 0) return { t: +r[0].date, v: r[0].value };
    if (after < 0) return { t: +r[r.length - 1].date, v: r[r.length - 1].value };
    const a = r[after - 1], b = r[after];
    return { t, v: a.value + ((b.value - a.value) * (t - +a.date)) / (+b.date - +a.date || 1) };
  };
  const inside = r.filter((x) => +x.date > from - 400 * DAY && +x.date < to + 400 * DAY);
  if (inside.some((x, i) => i > 0 && x.value < inside[i - 1].value)) return null;
  const a = at(from), b = at(to);
  if (b.t - a.t < 200 * DAY) return null;
  return Math.max(0, Math.round((((b.v - a.v) * (to - from)) / (b.t - a.t)) * 10) / 10);
}
