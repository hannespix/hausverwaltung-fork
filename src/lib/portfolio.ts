// Portfolioanalyse: Rendite, Leerstand, Kosten und Risiken je Objekt im Vergleich.

export type PortfolioInput = {
  id: string; name: string; city: string; purchasePrice: number | null;
  units: { label: string; area: number; rent: number | null; tenant: string | null; leaseEnd: Date | null; counts: boolean }[]; // rent null = leer
  arrears: number; costsOwn: number; costsAll: number; // des Bezugsjahrs; costsOwn = nicht umlagefähig, ohne Zinsen
  debtService: number; // Zins und Tilgung im Jahr
  energyValue: number | null; energyValidUntil: Date | null; dueComponents: string[];
};
export type PortfolioRisk =
  | { code: "vacancy"; level: 1 | 2; empty: number; units: number }
  | { code: "concentration"; level: 1 | 2; pct: number; tenant: string }
  | { code: "arrears"; level: 1 | 2; amount: number }
  | { code: "ending"; level: 1; count: number }
  | { code: "negative"; level: 2; amount: number }
  | { code: "thin"; level: 1; pct: number }
  | { code: "energy"; level: 1; value: number }
  | { code: "certificate"; level: 1 }
  | { code: "components"; level: 1 | 2; kinds: string[] };

const cents = (n: number) => Math.round(n * 100) / 100;

export function portfolioRow(p: PortfolioInput, now: Date) {
  const units = p.units.filter((u) => u.counts);
  const area = units.reduce((s, u) => s + u.area, 0);
  const empty = units.filter((u) => u.rent == null);
  const emptyArea = empty.reduce((s, u) => s + u.area, 0);
  const rentYear = cents(units.reduce((s, u) => s + (u.rent ?? 0), 0) * 12);
  const surplus = cents(rentYear - p.costsOwn - p.debtService);
  const vacancy = area > 0 ? emptyArea / area : units.length ? empty.length / units.length : 0;
  const risks: PortfolioRisk[] = [];
  if (empty.length) risks.push({ code: "vacancy", level: vacancy > 0.15 ? 2 : 1, empty: empty.length, units: units.length });
  // Miete je Mietpartei zusammenzählen: dieselbe Firma kann mehrere Einheiten haben
  const byTenant = new Map<string, number>();
  for (const u of units) if (u.rent && u.tenant) byTenant.set(u.tenant, (byTenant.get(u.tenant) ?? 0) + u.rent * 12);
  const top = [...byTenant].sort((a, b) => b[1] - a[1])[0];
  if (top && units.length > 1 && top[1] / rentYear > 0.25) risks.push({ code: "concentration", level: top[1] / rentYear > 0.4 ? 2 : 1, pct: Math.round((top[1] / rentYear) * 100), tenant: top[0] });
  if (rentYear && p.arrears > rentYear / 24) risks.push({ code: "arrears", level: p.arrears > rentYear / 12 ? 2 : 1, amount: p.arrears });
  const soon = +now + 240 * 86_400_000;
  const ending = units.filter((u) => u.rent != null && u.leaseEnd && +u.leaseEnd < soon).length;
  if (ending) risks.push({ code: "ending", level: 1, count: ending });
  if (rentYear && surplus < 0) risks.push({ code: "negative", level: 2, amount: surplus });
  else if (rentYear && surplus / rentYear < 0.15) risks.push({ code: "thin", level: 1, pct: Math.round((surplus / rentYear) * 100) });
  if (p.energyValue != null && p.energyValue > 160) risks.push({ code: "energy", level: 1, value: Math.round(p.energyValue) });
  if (p.energyValidUntil && p.energyValidUntil < now) risks.push({ code: "certificate", level: 1 });
  if (p.dueComponents.length) risks.push({ code: "components", level: p.dueComponents.length > 1 ? 2 : 1, kinds: p.dueComponents });
  const points = risks.reduce((s, r) => s + r.level, 0);
  return {
    id: p.id, name: p.name, city: p.city, units: units.length, empty: empty.length, area, vacancy, rentYear, arrears: p.arrears,
    rentPerSqm: area - emptyArea > 0 ? cents(rentYear / 12 / (area - emptyArea)) : null,
    costsOwn: p.costsOwn, costsPerSqm: area > 0 ? cents(p.costsAll / area / 12) : null, debtService: p.debtService, surplus,
    grossYield: p.purchasePrice ? rentYear / p.purchasePrice : null,
    netYield: p.purchasePrice ? (rentYear - p.costsOwn) / p.purchasePrice : null,
    risks: risks.sort((a, b) => b.level - a.level), risk: (points >= 4 ? 2 : points >= 2 ? 1 : 0) as 0 | 1 | 2,
  };
}
export type PortfolioRow = ReturnType<typeof portfolioRow>;

export function portfolioTotals(rows: PortfolioRow[], price: Map<string, number | null>) {
  const sum = (f: (r: PortfolioRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const area = sum((r) => r.area);
  // Rendite nur über Objekte mit Kaufpreis, sonst wäre sie zu hoch
  const priced = rows.filter((r) => price.get(r.id));
  const invested = priced.reduce((s, r) => s + price.get(r.id)!, 0);
  return {
    units: sum((r) => r.units), empty: sum((r) => r.empty), area, vacancy: area ? sum((r) => r.vacancy * r.area) / area : 0,
    rentYear: cents(sum((r) => r.rentYear)), costsOwn: cents(sum((r) => r.costsOwn)), debtService: cents(sum((r) => r.debtService)),
    surplus: cents(sum((r) => r.surplus)), arrears: cents(sum((r) => r.arrears)),
    netYield: invested ? priced.reduce((s, r) => s + r.rentYear - r.costsOwn, 0) / invested : null, priced: priced.length,
  };
}
