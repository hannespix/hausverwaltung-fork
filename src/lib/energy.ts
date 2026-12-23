// Energie je Objekt: Verbrauch je m², Entwicklung, grobe Effizienzklasse, CO2-Stufe und Ansatzpunkte zum Sparen.
import { co2Split } from "@/lib/allocation/co2";

/** CO2 je kWh Heizwert laut Emissionsberichterstattungsverordnung: Erdgas 0,201 kg, Heizöl 0,266 kg. */
const FACTORS: [RegExp, "GAS" | "OEL" | "FERNWAERME" | "WAERMEPUMPE" | "HOLZ", number][] = [
  [/fernw|nahw/i, "FERNWAERME", 0],
  [/w[äa]e?rmepumpe|strom/i, "WAERMEPUMPE", 0],
  [/holz|pellet/i, "HOLZ", 0],
  [/[öo]e?l/i, "OEL", 0.266],
  [/gas/i, "GAS", 0.201],
];
export type EnergySource = "GAS" | "OEL" | "FERNWAERME" | "WAERMEPUMPE" | "HOLZ" | "UNBEKANNT";
export function energySource(f: { energySource?: unknown; heating?: unknown }): { source: EnergySource; factor: number } {
  const s = `${f.energySource ?? ""} ${f.heating === "FERNWAERME" ? "fernwärme" : f.heating === "WAERMEPUMPE" ? "wärmepumpe" : ""}`;
  const hit = FACTORS.find(([re]) => re.test(s));
  return hit ? { source: hit[1], factor: hit[2] } : { source: "UNBEKANNT", factor: 0 };
}

const CLASSES: [number, string][] = [[30, "A+"], [50, "A"], [75, "B"], [100, "C"], [130, "D"], [160, "E"], [200, "F"], [250, "G"], [Infinity, "H"]];
/** Klasse nach Anlage 10 GEG; die Skala bezieht sich auf die Gebäudenutzfläche (rund 1,2 × Wohnfläche). */
export const energyClass = (kwhPerSqm: number) => CLASSES.find(([max]) => kwhPerSqm / 1.2 < max)![1];

export type EnergyYear = { year: number; cost: number; co2Kg: number; co2Cost: number; kwh: number };
export type EnergyTip = { code: "balance" | "ceiling" | "windows" | "highUnits" | "rising" | "co2Data" | "incomplete"; saving: number; units?: string; pct?: number };

/** kWh einer Kostenposition bzw. eines Jahres: gemessen (Wärme- oder Gaszähler), sonst aus dem CO2-Ausstoß zurückgerechnet. */
export const kwhOf = (measured: number, co2Kg: number, factor: number) => (measured > 0 ? measured : factor > 0 && co2Kg > 0 ? Math.round(co2Kg / factor) : 0);

export function energyReport(o: {
  area: number; buildYear: number | null; nonResidential: boolean; years: EnergyYear[]; year: number;
  units: { label: string; area: number; heat: number }[]; // Heizverbrauch je Einheit im Jahr
}) {
  const cur = o.years.find((y) => y.year === o.year) ?? { year: o.year, cost: 0, co2Kg: 0, co2Cost: 0, kwh: 0 };
  const prev = o.years.find((y) => y.year === o.year - 1) ?? null;
  const perSqm = o.area > 0 ? cur.kwh / o.area : 0;
  const co2 = o.area > 0 && cur.co2Kg > 0 ? co2Split(cur.co2Cost, cur.co2Kg, o.area, o.nonResidential) : null;
  const change = prev && prev.kwh > 0 && cur.kwh > 0 ? Math.round((cur.kwh / prev.kwh - 1) * 100) : null;
  const tips: EnergyTip[] = [];
  // Über 0,50 € je kWh kostet Heizen nirgends: dann fehlen Zählerstände, und je m² gerechnete Aussagen wären falsch
  const incomplete = cur.kwh > 0 && cur.cost / cur.kwh > 0.5;
  const round = (n: number) => Math.round(n / 10) * 10;
  if (perSqm > 100) tips.push({ code: "balance", saving: round(cur.cost * 0.08) });
  if (perSqm > 160) tips.push({ code: "ceiling", saving: round(cur.cost * 0.12) });
  if (perSqm > 130 && o.buildYear && o.buildYear < 1995) tips.push({ code: "windows", saving: 0 });
  // Einheiten, die je m² mehr als das 1,5-Fache des mittleren Wertes verbrauchen (ab drei Einheiten)
  const heat = o.units.filter((u) => u.heat > 0 && u.area > 0).map((u) => ({ label: u.label, q: u.heat / u.area }));
  if (heat.length >= 3) {
    const s = heat.map((h) => h.q).sort((a, b) => a - b);
    const median = (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
    const high = heat.filter((h) => h.q > median * 1.5);
    if (high.length) tips.push({ code: "highUnits", saving: 0, units: high.map((h) => h.label).slice(0, 6).join(", ") });
  }
  if (incomplete) tips.push({ code: "incomplete", saving: 0 });
  if (!incomplete && change != null && change > 10) tips.push({ code: "rising", saving: 0, pct: change });
  if (cur.cost > 0 && !cur.kwh) tips.push({ code: "co2Data", saving: 0 });
  return { ...cur, perSqm: Math.round(perSqm), incomplete, class: perSqm > 0 && !incomplete ? energyClass(perSqm) : null, co2, change: incomplete ? null : change, tips };
}
