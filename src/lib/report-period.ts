// Zeiträume des Eigentümerberichts: Quartal oder Kalenderjahr, als „2027-Q1“ bzw. „2027“.
import type { OwnerReportCycle } from "@prisma/client";

const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
export type Period = { key: string; from: Date; to: Date }; // to einschließlich

export function parsePeriod(key: string): Period | null {
  const m = /^(20\d\d)(?:-Q([1-4]))?$/.exec(key);
  if (!m) return null;
  const y = Number(m[1]), q = m[2] ? Number(m[2]) : 0;
  return q ? { key, from: day(y, q * 3 - 3, 1), to: day(y, q * 3, 0) } : { key, from: day(y, 0, 1), to: day(y, 11, 31) };
}
/** Letzter vollständig abgelaufener Zeitraum. */
export function lastPeriod(cycle: OwnerReportCycle, now: Date): Period | null {
  const y = now.getUTCFullYear(), q = Math.floor(now.getUTCMonth() / 3); // q = Nummer des Vorquartals, 0 = Q4 des Vorjahres
  return cycle === "NONE" ? null : parsePeriod(cycle === "YEARLY" ? `${y - 1}` : q ? `${y}-Q${q}` : `${y - 1}-Q4`);
}
/** Auswahl für „Bericht erstellen“: die letzten vier Quartale und zwei Jahre, neueste zuerst. */
export function recentPeriods(now: Date): string[] {
  const out: string[] = [];
  let p = lastPeriod("QUARTERLY", now)!;
  for (let i = 0; i < 4; i++) { out.push(p.key); p = lastPeriod("QUARTERLY", p.from)!; }
  const y = now.getUTCFullYear();
  return [...out, `${y - 1}`, `${y - 2}`];
}
