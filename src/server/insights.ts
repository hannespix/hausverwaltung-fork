import "server-only";
import { prisma } from "@/lib/prisma";
import { findAnomalies, type AnomalyProperty } from "@/lib/anomalies";
import { energyReport, energySource, kwhOf } from "@/lib/energy";
import { matchLaws, type LawProperty } from "@/lib/law-changes";
import { checkInvoice, readInvoice } from "@/lib/invoice-check";
import { loanYear } from "@/lib/loan";
import { maintenancePlan } from "@/lib/maintenance-plan";
import { yearUsage } from "@/lib/meter-year";
import { portfolioRow, portfolioTotals } from "@/lib/portfolio";
import { rentColdAt } from "@/lib/rent-components";
import type { Features } from "@/lib/unit-file";

// Auswertungen über den ganzen Bestand (Prüfung, Portfolio, Energie, Instandhaltungsplan, Rechtsänderungen):
// Daten laden und an die reinen Funktionen in lib übergeben. Nichts wird gespeichert.

const HEAT = ["HEIZUNG", "WARMWASSER"] as const;
const GAS_KWH = 10; // kWh je m³ Erdgas (Brennwert × Zustandszahl), Näherung
const active = (l: { startDate: Date; endDate: Date | null }, now: Date) => l.startDate <= now && (!l.endDate || l.endDate >= now);
const num = (f: Features, k: string) => (typeof f[k] === "number" ? (f[k] as number) : f[k] != null && f[k] !== "" && Number.isFinite(Number(f[k])) ? Number(f[k]) : null);
const areaOf = (p: { areaModel: boolean; totalArea: unknown; buildings: { units: { area: unknown }[] }[] }) =>
  p.areaModel && Number(p.totalArea) > 0 ? Number(p.totalArea) : p.buildings.reduce((s, b) => s + b.units.reduce((x, u) => x + Number(u.area), 0), 0);

/** Offene, fällige Forderungen je Objekt (ohne Kaution), in der Datenbank summiert. */
export async function arrearsByProperty(tenantId: string, now: Date): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<{ id: string; open: unknown }[]>`
    SELECT x.pid AS id, SUM(x.rest) AS open FROM (
      SELECT COALESCE(b."propertyId", aa."propertyId") AS pid, c."amount" - COALESCE((SELECT SUM(p."amount") FROM "Payment" p WHERE p."chargeId" = c."id"), 0) AS rest
      FROM "Charge" c
      LEFT JOIN "Lease" l ON l."id" = c."leaseId" LEFT JOIN "Unit" u ON u."id" = l."unitId" LEFT JOIN "Building" b ON b."id" = u."buildingId"
      LEFT JOIN "AreaAllocation" aa ON aa."id" = c."areaAllocationId"
      WHERE c."tenantId" = ${tenantId} AND c."dueDate" < ${now} AND c."type"::text <> 'KAUTION'
    ) x WHERE x.rest > 0.005 AND x.pid IS NOT NULL GROUP BY x.pid`;
  return new Map(rows.map((r) => [r.id, Math.round(Number(r.open) * 100) / 100]));
}

export async function loadAnomalies(tenantId: string, now = new Date(), propertyId?: string) {
  const Y = now.getUTCFullYear();
  const [tenant, props] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { currency: true } }),
    prisma.property.findMany({
      where: { tenantId, ...(propertyId ? { id: propertyId } : {}) },
      select: {
        id: true, name: true, management: true, areaModel: true, totalArea: true,
        costEntries: { where: { year: { gte: Y - 4 } }, select: { year: true, type: true, amount: true, umlagefaehig: true } },
        tickets: { where: { createdAt: { gte: new Date(+now - 366 * 86_400_000) } }, select: { title: true, description: true, unitId: true, createdAt: true } },
        buildings: {
          select: {
            units: {
              select: {
                id: true, label: true, area: true, leases: { select: { startDate: true, endDate: true } },
                meters: { where: { removedAt: null }, select: { type: true, readings: { where: { date: { gte: new Date(Date.UTC(Y - 4, 0, 1)) } }, select: { date: true, value: true } } } },
              },
            },
          },
        },
      },
    }),
  ]);
  const list: AnomalyProperty[] = props.map((p) => {
    const usage: AnomalyProperty["usage"] = [];
    for (const u of p.buildings.flatMap((b) => b.units)) for (const y of [Y - 1, Y - 2]) {
      const byType = new Map<string, number>();
      const start = new Date(Date.UTC(y, 0, 1)), end = new Date(Date.UTC(y, 11, 31));
      for (const m of u.meters) {
        const v = yearUsage(m.readings.map((r) => ({ date: r.date, value: Number(r.value) })), y);
        if (v != null) byType.set(m.type, (byType.get(m.type) ?? 0) + v);
      }
      const occupied = u.leases.some((l) => l.startDate <= start && (!l.endDate || l.endDate >= end));
      for (const [type, value] of byType) usage.push({ unitId: u.id, unit: u.label, type, year: y, value, occupied });
    }
    return {
      id: p.id, name: p.name, area: areaOf(p), weg: p.management === "WEG", usage, tickets: p.tickets,
      costs: p.costEntries.map((c) => ({ ...c, amount: Number(c.amount) })),
    };
  });
  // Der Vergleichswert stammt aus Deutschland und gilt nur für Euro
  return findAnomalies(list, now, { benchmark: tenant?.currency === "EUR" });
}

export async function loadEnergy(tenantId: string, year: number) {
  const props = await prisma.property.findMany({
    where: { tenantId }, orderBy: { name: "asc" },
    select: {
      id: true, name: true, type: true, buildYear: true, features: true, areaModel: true, totalArea: true,
      costEntries: { where: { year: { in: [year, year - 1, year - 2] }, type: { in: [...HEAT] } }, select: { year: true, amount: true, co2Cost: true, co2Kg: true } },
      meters: { where: { type: { in: ["WAERME", "GAS"] } }, select: { type: true, readings: { select: { date: true, value: true } } } },
      buildings: { select: { units: { select: { label: true, area: true, meters: { where: { type: { in: ["WAERME", "GAS"] } }, select: { type: true, readings: { select: { date: true, value: true } } } } } } } },
    },
  });
  return props.map((p) => {
    const f = p.features as Features;
    const { source, factor } = energySource(f);
    const kwh = (ms: { type: string; readings: { date: Date; value: unknown }[] }[], y: number) =>
      ms.reduce((s, m) => s + (yearUsage(m.readings.map((r) => ({ date: r.date, value: Number(r.value) })), y) ?? 0) * (m.type === "GAS" ? GAS_KWH : 1), 0);
    const units = p.buildings.flatMap((b) => b.units);
    const years = [year - 2, year - 1, year].map((y) => {
      const c = p.costEntries.filter((x) => x.year === y);
      const sum = (k: "amount" | "co2Cost" | "co2Kg") => c.reduce((s, x) => s + Number(x[k] ?? 0), 0);
      const co2Kg = sum("co2Kg");
      // Hauptzähler des Hauses vor der Summe der Wohnungszähler (die enthält keine Leitungsverluste)
      const measured = kwh(p.meters, y) || units.reduce((s, u) => s + kwh(u.meters, y), 0);
      return { year: y, cost: Math.round(sum("amount") * 100) / 100, co2Cost: sum("co2Cost"), co2Kg, kwh: Math.round(kwhOf(measured, co2Kg, factor)) };
    });
    const area = areaOf(p);
    return {
      id: p.id, name: p.name, area, source, years, certificate: { value: num(f, "energyValue"), cls: (f.energyClass as string) ?? null, until: (f.energyValidUntil as string) ?? null },
      report: energyReport({ area, buildYear: p.buildYear, nonResidential: p.type === "GEWERBE", years, year, units: units.map((u) => ({ label: u.label, area: Number(u.area), heat: kwh(u.meters, year) })) }),
    };
  });
}

type PlanSource = { buildYear: number | null; features: unknown; areaModel: boolean; totalArea: unknown; components: { kind: string; year: number | null; lifetimeYears: number | null; cost: unknown; note: string | null }[]; costEntries: { type: string }[]; buildings: { units: { area: unknown }[] }[] };
export function planOf(p: PlanSource, now: Date) {
  const f = (p.features ?? {}) as Features;
  const window = num(f, "windowYear"), electrics = num(f, "electricsYear");
  return maintenancePlan({
    buildYear: p.buildYear, area: areaOf(p), now, hasElevator: f.elevator === true || p.costEntries.some((c) => c.type === "AUFZUG"),
    known: { ...(window ? { FENSTER: window } : {}), ...(electrics ? { ELEKTRIK: electrics } : {}) },
    components: p.components.map((c) => ({ ...c, cost: c.cost == null ? null : Number(c.cost) })),
  });
}
const planSelect = {
  buildYear: true, features: true, areaModel: true, totalArea: true, components: true,
  costEntries: { where: { type: "AUFZUG" as const }, select: { type: true }, take: 1 },
};

export async function loadPlans(tenantId: string, now = new Date()) {
  const props = await prisma.property.findMany({
    where: { tenantId }, orderBy: { name: "asc" },
    select: { id: true, name: true, ...planSelect, buildings: { select: { units: { select: { area: true } } } }, reserves: { select: { transactions: { select: { amount: true } } } } },
  });
  return props.map((p) => ({
    id: p.id, name: p.name, area: areaOf(p), buildYear: p.buildYear, plan: planOf(p, now),
    reserve: p.reserves.length ? Math.round(p.reserves.reduce((s, r) => s + r.transactions.reduce((x, t) => x + Number(t.amount), 0), 0) * 100) / 100 : null,
  }));
}

export async function loadPortfolio(tenantId: string, now = new Date()) {
  const Y = now.getUTCFullYear();
  const [props, arrears] = await Promise.all([
    prisma.property.findMany({
      where: { tenantId, management: "MIET" }, orderBy: { name: "asc" },
      select: {
        id: true, name: true, city: true, purchasePrice: true, loans: true, buildYear: true, features: true, areaModel: true, totalArea: true, components: true,
        areaAllocations: { where: { outdoor: false }, select: { area: true, pricePerSqm: true, from: true, to: true, label: true, person: { select: { firstName: true, lastName: true } } } },
        costEntries: { where: { year: { in: [Y - 1, Y] } }, select: { year: true, type: true, amount: true, umlagefaehig: true } },
        buildings: {
          select: {
            units: {
              select: {
                label: true, area: true, excludeFromOccupancy: true,
                leases: {
                  where: { startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gte: now } }] },
                  select: { startDate: true, endDate: true, rentCold: true, adjustments: true, renters: { select: { person: { select: { firstName: true, lastName: true } } }, take: 2 } },
                },
              },
            },
          },
        },
      },
    }),
    arrearsByProperty(tenantId, now),
  ]);
  const name = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
  const rows = props.map((p) => {
    const year = p.costEntries.some((c) => c.year === Y - 1) ? Y - 1 : Y;
    const costs = p.costEntries.filter((c) => c.year === year && c.type !== "SCHULDZINSEN");
    const f = p.features as Features;
    const units = p.areaModel
      ? (() => {
          const cur = p.areaAllocations.filter((a) => a.from <= now && (!a.to || a.to >= now));
          const used = cur.reduce((s, a) => s + Number(a.area), 0);
          const rest = Math.max(0, Number(p.totalArea ?? 0) - used);
          return [
            ...cur.map((a) => ({ label: a.label ?? "", area: Number(a.area), rent: Number(a.area) * Number(a.pricePerSqm ?? 0), tenant: (a.person ? name(a.person) : a.label) || null, leaseEnd: a.to, counts: true })),
            ...(rest > 0.01 ? [{ label: "", area: rest, rent: null, tenant: null, leaseEnd: null, counts: true }] : []),
          ];
        })()
      : p.buildings.flatMap((b) => b.units).map((u) => {
          const l = u.leases.filter((x) => active(x, now));
          return {
            label: u.label, area: Number(u.area), counts: !u.excludeFromOccupancy, leaseEnd: l[0]?.endDate ?? null,
            rent: l.length ? l.reduce((s, x) => s + rentColdAt(x.rentCold, x.adjustments, now), 0) : null,
            tenant: l[0]?.renters.map((r) => name(r.person)).join(", ") || null,
          };
        });
    return portfolioRow({
      id: p.id, name: p.name, city: p.city, purchasePrice: p.purchasePrice == null ? null : Number(p.purchasePrice), units,
      arrears: arrears.get(p.id) ?? 0,
      costsOwn: costs.filter((c) => !c.umlagefaehig).reduce((s, c) => s + Number(c.amount), 0),
      costsAll: costs.reduce((s, c) => s + Number(c.amount), 0),
      debtService: p.loans.map((l) => loanYear(l, Y)).reduce((s, x) => s + x.interest + x.principal, 0),
      energyValue: num(f, "energyValue"), energyValidUntil: f.energyValidUntil ? new Date(`${f.energyValidUntil}T00:00:00Z`) : null,
      dueComponents: planOf(p, now).overdue,
    }, now);
  });
  return { rows, totals: portfolioTotals(rows, new Map(props.map((p) => [p.id, p.purchasePrice == null ? null : Number(p.purchasePrice)]))) };
}

export async function loadLaws(tenantId: string, now = new Date()) {
  const Y = now.getUTCFullYear();
  const [props, checks] = await Promise.all([
    prisma.property.findMany({
      where: { tenantId }, orderBy: { name: "asc" },
      select: {
        id: true, name: true, management: true, rentCapPercent: true, buildYear: true, features: true, areaModel: true, totalArea: true, components: true,
        costEntries: { where: { year: { gte: Y - 2 } }, select: { type: true, year: true, umlagefaehig: true } },
        maintenance: { select: { title: true } }, appointments: { where: { start: { gte: now } }, select: { title: true } },
        buildings: { select: { units: { select: { type: true, area: true, features: true, meters: { where: { removedAt: null, type: { in: ["WAERME", "WASSER_WARM"] } }, select: { radioId: true } }, leases: { where: { startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gte: now } }] }, select: { adjustments: { where: { type: "INDEX" }, select: { id: true }, take: 1 } } } } } } },
      },
    }),
    prisma.lawCheck.findMany({ where: { tenantId }, select: { propertyId: true, lawKey: true } }),
  ]);
  const list: LawProperty[] = props.map((p) => {
    const f = p.features as Features;
    const units = p.buildings.flatMap((b) => b.units);
    const plan = planOf(p, now).parts.find((x) => x.kind === "HEIZUNG");
    const meters = units.flatMap((u) => u.meters);
    return {
      id: p.id, name: p.name, weg: p.management === "WEG", homes: units.filter((u) => u.type === "WOHNUNG" || u.type === "ZIMMER").length, commercial: units.filter((u) => u.type === "GEWERBE").length,
      buildYear: p.buildYear, rentCapPercent: p.rentCapPercent, source: energySource(f).source,
      centralHotWater: f.hotWater === "ZENTRAL" || p.costEntries.some((c) => c.type === "WARMWASSER"),
      heatingYear: p.components.find((c) => c.kind === "HEIZUNG")?.year ?? null, heatingDueBy: plan?.due ?? null,
      energyValidUntil: (f.energyValidUntil as string) ?? null,
      oldMeters: meters.length > 0 && meters.some((m) => !m.radioId), // ohne Funk-ID vermutlich nicht fernablesbar
      hasIndexLease: units.some((u) => u.leases.some((l) => l.adjustments.length > 0)),
      hasCableCosts: p.costEntries.some((c) => c.type === "KABEL" && c.umlagefaehig && c.year >= 2025),
      hasLegionellaDate: [...p.maintenance, ...p.appointments].some((x) => /legionell/i.test(x.title)),
    };
  });
  return matchLaws(list, new Set(checks.map((c) => `${c.propertyId}|${c.lawKey}`)), now.toISOString().slice(0, 10));
}

/** Eingangsrechnungen der letzten 18 Monate lesen und prüfen (neueste zuerst). */
export async function loadInvoiceChecks(tenantId: string, now = new Date(), take = 300) {
  const [docs, contractors, offers] = await Promise.all([
    prisma.document.findMany({
      where: { tenantId, category: { in: ["RECHNUNG", "ERECHNUNG"] }, createdAt: { gte: new Date(+now - 550 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take,
      select: { id: true, name: true, content: true, contentAt: true, invoiceNo: true, invoiceTotal: true, propertyId: true, createdAt: true, property: { select: { name: true } } },
    }),
    prisma.contractor.findMany({ where: { tenantId }, select: { id: true, name: true, bankName: true, email: true } }),
    prisma.offer.findMany({ where: { tenantId, accepted: true }, select: { contractorId: true, amount: true, ticket: { select: { title: true, propertyId: true } } } }),
  ]);
  const read = docs.map((d) => ({ doc: d, inv: readInvoice(d.id, (d.content ?? "").slice(0, 20_000), contractors, { number: d.invoiceNo, total: d.invoiceTotal == null ? null : Number(d.invoiceTotal) }) }));
  const propIds = [...new Set(docs.flatMap((d) => d.propertyId ?? []))];
  const years = [...new Set(read.flatMap((r) => (r.inv.year ? [r.inv.year, r.inv.year - 1] : [])))];
  const costs = propIds.length ? await prisma.costEntry.groupBy({ by: ["propertyId", "year", "type"], where: { tenantId, propertyId: { in: propIds }, year: { in: years } }, _sum: { amount: true } }) : [];
  const byYear = (pid: string | null, year: number | null) => Object.fromEntries(costs.filter((c) => c.propertyId === pid && c.year === year).map((c) => [c.type, Number(c._sum.amount ?? 0)]));
  const others = read.map((r) => r.inv);
  return read.map(({ doc, inv }) => ({
    id: doc.id, name: doc.name, property: doc.property?.name ?? null, createdAt: doc.createdAt, pending: !doc.contentAt && !doc.invoiceTotal, ...inv,
    findings: checkInvoice(inv, {
      others, costsBefore: byYear(doc.propertyId, inv.year && inv.year - 1), costsNow: byYear(doc.propertyId, inv.year),
      offers: offers.filter((o) => !doc.propertyId || !o.ticket.propertyId || o.ticket.propertyId === doc.propertyId).map((o) => ({ ticket: o.ticket.title, contractorId: o.contractorId, amount: Number(o.amount) })),
    }),
  }));
}
