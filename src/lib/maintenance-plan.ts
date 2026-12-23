// Vorausschauende Instandhaltung: Bauteile mit üblicher Lebensdauer und grober Kostenschätzung (je m² Fläche bzw. fest),
// daraus ein Zehnjahresplan. Alle Werte lassen sich am Objekt überschreiben; Schätzungen sind als solche gekennzeichnet.

export type ComponentDef = { kind: string; years: number; perSqm: number; fixed?: number };
export const COMPONENTS: ComponentDef[] = [
  { kind: "HEIZUNG", years: 20, perSqm: 90 },
  { kind: "DACH", years: 40, perSqm: 160 },
  { kind: "FENSTER", years: 30, perSqm: 140 },
  { kind: "FASSADE", years: 40, perSqm: 170 },
  { kind: "ELEKTRIK", years: 40, perSqm: 110 },
  { kind: "LEITUNGEN", years: 40, perSqm: 130 },
  { kind: "AUFZUG", years: 25, perSqm: 0, fixed: 70_000 },
  { kind: "TREPPENHAUS", years: 15, perSqm: 20 },
  { kind: "RAUCHMELDER", years: 10, perSqm: 3 },
  { kind: "HAUSTUER", years: 25, perSqm: 12 },
];

export type ComponentInput = { kind: string; year: number | null; lifetimeYears: number | null; cost: number | null; note: string | null };
export type PlanPart = { kind: string; year: number | null; lifetime: number; due: number | null; cost: number; estimated: boolean; ownLifetime: boolean; assumed: boolean; note: string | null };

/**
 * year je Bauteil: eigene Angabe, sonst Merkmal der Hausakte (Fenster, Elektrik), sonst Baujahr, wenn die Lebensdauer seitdem
 * noch nicht um ist (assumed). Ist sie um, wurde vermutlich erneuert: dann bleibt es offen, statt Alarm zu schlagen.
 */
export function maintenancePlan(o: { buildYear: number | null; area: number; hasElevator: boolean; known: Partial<Record<string, number>>; components: ComponentInput[]; now: Date }) {
  const Y = o.now.getUTCFullYear();
  const parts: PlanPart[] = COMPONENTS.filter((c) => c.kind !== "AUFZUG" || o.hasElevator || o.components.some((x) => x.kind === "AUFZUG")).map((c) => {
    const own = o.components.find((x) => x.kind === c.kind);
    const lifetime = own?.lifetimeYears ?? c.years;
    const known = own?.year ?? o.known[c.kind] ?? null;
    const assumed = known == null && o.buildYear != null && o.buildYear + lifetime > Y;
    const year = known ?? (assumed ? o.buildYear : null);
    return {
      kind: c.kind, year, lifetime, due: year == null ? null : year + lifetime,
      cost: own?.cost ?? Math.round((c.fixed ?? c.perSqm * o.area) / 100) * 100,
      estimated: own?.cost == null, ownLifetime: own?.lifetimeYears != null, assumed, note: own?.note ?? null,
    };
  });
  // Überfälliges fällt ins kommende Jahr
  const years = Array.from({ length: 10 }, (_, i) => {
    const year = Y + 1 + i;
    const list = parts.filter((p) => p.due != null && Math.max(p.due, Y + 1) === year);
    return { year, parts: list.map((p) => p.kind), total: list.reduce((s, p) => s + p.cost, 0) };
  });
  const total = years.reduce((s, y) => s + y.total, 0);
  return { parts, years, total, perYear: Math.ceil(total / 10), overdue: parts.filter((p) => p.due != null && p.due <= Y).map((p) => p.kind), unknown: parts.filter((p) => p.year == null).map((p) => p.kind) };
}
