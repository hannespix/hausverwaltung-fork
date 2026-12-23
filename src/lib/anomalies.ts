// Auffälligkeiten in Kosten, Verbrauch und Schäden je Objekt: Vergleich mit Vorjahren, mit dem Bundesschnitt und untereinander.
import { damageKind, type DamageKind } from "@/lib/damage";

/**
 * Betriebskostenspiegel des Deutschen Mieterbunds, Abrechnungsjahr 2024: Euro je m² und Monat, Bundesdurchschnitt.
 * Wasser/Entwässerung und Heizung/Warmwasser weist er nur zusammen aus.
 */
export const BENCHMARK: { key: string; types: string[]; value: number }[] = [
  { key: "GRUNDSTEUER", types: ["GRUNDSTEUER"], value: 0.18 },
  { key: "WASSER_GESAMT", types: ["WASSER", "ENTWAESSERUNG"], value: 0.29 },
  { key: "HEIZUNG_GESAMT", types: ["HEIZUNG", "WARMWASSER"], value: 1.32 },
  { key: "AUFZUG", types: ["AUFZUG"], value: 0.2 },
  { key: "MUELL", types: ["MUELL"], value: 0.16 },
  { key: "GEBAEUDEREINIGUNG", types: ["GEBAEUDEREINIGUNG"], value: 0.21 },
  { key: "GARTENPFLEGE", types: ["GARTENPFLEGE"], value: 0.15 },
  { key: "BELEUCHTUNG", types: ["BELEUCHTUNG"], value: 0.06 },
  { key: "SCHORNSTEIN", types: ["SCHORNSTEIN"], value: 0.04 },
  { key: "VERSICHERUNG", types: ["VERSICHERUNG"], value: 0.31 },
  { key: "HAUSWART", types: ["HAUSWART"], value: 0.37 },
];

export type AnomalyProperty = {
  id: string; name: string; area: number; weg: boolean;
  costs: { year: number; type: string; amount: number; umlagefaehig: boolean }[];
  /** Verbrauch je Einheit und Jahr; occupied = ganzjährig bewohnt */
  usage: { unitId: string; unit: string; type: string; year: number; value: number; occupied: boolean }[];
  tickets: { title: string; description: string | null; unitId: string | null; createdAt: Date }[];
};
export type Anomaly = { propertyId: string; property: string; level: 1 | 2; money: number } & (
  | { code: "costUp"; type: string; year: number; now: number; before: number; pct: number; running: boolean }
  | { code: "costMissing"; type: string; year: number; before: number }
  | { code: "benchmark"; type: string; year: number; cents: number; average: number }
  | { code: "usageUp"; type: string; unit: string; year: number; now: number; before: number; pct: number }
  | { code: "usageZero"; type: string; unit: string; year: number }
  | { code: "repairs"; perSqm: number; perYear: number }
  | { code: "repeated"; kind: DamageKind; count: number; last: string }
);

const cents = (n: number) => Math.round(n * 100) / 100;
const NOT_REPAIR = ["VERWALTUNG", "SCHULDZINSEN"];
/** Mindestanstieg je Zählerart, damit kleine Schwankungen nicht melden (m³ bzw. kWh). */
const USAGE_MIN: Record<string, number> = { WASSER_KALT: 15, WASSER_WARM: 8, WAERME: 800, GAS: 80, STROM: 400 };

export function findAnomalies(list: AnomalyProperty[], now: Date, opts: { benchmark: boolean } = { benchmark: true }): Anomaly[] {
  const Y = now.getUTCFullYear();
  const out: Anomaly[] = [];
  for (const p of list) {
    const base = { propertyId: p.id, property: p.name };
    const sum = (year: number) => {
      const m = new Map<string, number>();
      for (const c of p.costs) if (c.year === year && c.umlagefaehig) m.set(c.type, cents((m.get(c.type) ?? 0) + c.amount));
      return m;
    };
    const years = new Map([Y, Y - 1, Y - 2, Y - 3, Y - 4].map((y) => [y, sum(y)]));

    for (const y of [Y, Y - 1]) {
      const cur = years.get(y)!;
      if (!cur.size) continue;
      // Vergleichswert: Durchschnitt der bis zu drei Vorjahre, in denen die Kostenart vorkam
      const before = (type: string) => {
        const v = [y - 1, y - 2, y - 3].flatMap((x) => (years.get(x)?.has(type) ? [years.get(x)!.get(type)!] : []));
        return v.length ? cents(v.reduce((a, b) => a + b, 0) / v.length) : 0;
      };
      for (const [type, n] of cur) {
        const b = before(type);
        if (b > 0 && n > b * 1.15 && n - b > 100)
          out.push({ ...base, code: "costUp", level: n > b * 1.35 ? 2 : 1, money: cents(n - b), type, year: y, now: n, before: b, pct: Math.round((n / b - 1) * 100), running: y === Y });
      }
      if (y < Y) for (const [type, b] of years.get(y - 1)!) if (!cur.has(type) && b > 100) out.push({ ...base, code: "costMissing", level: 1, money: b, type, year: y, before: b });
    }

    // Bundesschnitt nur für das letzte abgeschlossene Jahr mit Kosten; WEG-Kosten sind anders abgegrenzt
    if (opts.benchmark && p.area > 0 && !p.weg) {
      const y = years.get(Y - 1)!.size ? Y - 1 : years.get(Y - 2)!.size ? Y - 2 : 0;
      if (y) for (const b of BENCHMARK) {
        const total = b.types.reduce((s, t) => s + (years.get(y)!.get(t) ?? 0), 0);
        const q = total / p.area / 12;
        const extra = total - b.value * p.area * 12;
        if (q > b.value * 1.6 && extra > 200) out.push({ ...base, code: "benchmark", level: 1, money: cents(extra), type: b.key, year: y, cents: Math.round(q * 100), average: Math.round(b.value * 100) });
      }
    }

    const usage = new Map(p.usage.map((u) => [`${u.unitId}|${u.type}|${u.year}`, u]));
    for (const u of p.usage) {
      if (u.year < Y - 1 || u.year === Y) continue; // laufendes Jahr ist unvollständig
      const prev = usage.get(`${u.unitId}|${u.type}|${u.year - 1}`);
      if (!prev || prev.value <= 0) continue;
      const min = USAGE_MIN[u.type] ?? 100;
      if (u.value > prev.value * 1.4 && u.value - prev.value > min)
        out.push({ ...base, code: "usageUp", level: 2, money: 0, type: u.type, unit: u.unit, year: u.year, now: u.value, before: prev.value, pct: Math.round((u.value / prev.value - 1) * 100) });
      else if (u.value === 0 && u.occupied && prev.value > min) out.push({ ...base, code: "usageZero", level: 1, money: 0, type: u.type, unit: u.unit, year: u.year });
    }

    const rep = p.costs.filter((c) => (c.year === Y || c.year === Y - 1) && !c.umlagefaehig && !NOT_REPAIR.includes(c.type)).reduce((s, c) => s + c.amount, 0) / 2;
    if (p.area > 0 && rep / p.area > 18) out.push({ ...base, code: "repairs", level: 1, money: cents(rep), perSqm: cents(rep / p.area), perYear: cents(rep) });

    const groups = new Map<string, { kind: DamageKind; list: typeof p.tickets }>();
    for (const t of p.tickets) {
      if (+now - +t.createdAt > 366 * 86_400_000) continue;
      const kind = damageKind(`${t.title} ${t.description ?? ""}`);
      if (kind === "SONST") continue;
      const key = `${kind}|${kind === "HEIZUNG" || kind === "AUFZUG" ? "" : (t.unitId ?? "")}`;
      const g = groups.get(key) ?? { kind, list: [] };
      g.list.push(t);
      groups.set(key, g);
    }
    for (const g of groups.values())
      if (g.list.length >= 3) {
        const last = g.list.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
        out.push({ ...base, code: "repeated", level: 2, money: 0, kind: g.kind, count: g.list.length, last: last.title });
      }
  }
  return out.sort((a, b) => b.level - a.level || b.money - a.money);
}
