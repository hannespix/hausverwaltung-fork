import { describe, expect, it } from "vitest";
import { findAnomalies, type AnomalyProperty } from "./anomalies";
import { energyClass, energyReport, energySource, kwhOf } from "./energy";
import { maintenancePlan } from "./maintenance-plan";
import { portfolioRow, portfolioTotals, type PortfolioInput } from "./portfolio";
import { LAWS, matchLaws, type LawProperty } from "./law-changes";
import de from "../../messages/de.json";

const now = new Date("2027-03-01T00:00:00Z");

describe("Auffälligkeiten", () => {
  const base: AnomalyProperty = { id: "p", name: "Haus", area: 500, weg: false, costs: [], usage: [], tickets: [] };
  const c = (year: number, type: string, amount: number, umlagefaehig = true) => ({ year, type, amount, umlagefaehig });
  it("vergleicht mit dem Schnitt der drei Vorjahre", () => {
    const r = findAnomalies([{ ...base, costs: [c(2023, "MUELL", 900), c(2024, "MUELL", 1000), c(2025, "MUELL", 1100), c(2026, "MUELL", 1500)] }], now);
    expect(r.find((x) => x.code === "costUp")).toMatchObject({ year: 2026, before: 1000, now: 1500, pct: 50, level: 2, money: 500 });
  });
  it("meldet fehlende Kosten nur für abgeschlossene Jahre", () => {
    const r = findAnomalies([{ ...base, costs: [c(2025, "AUFZUG", 800), c(2025, "MUELL", 900), c(2026, "MUELL", 900), c(2027, "GARTENPFLEGE", 50)] }], now);
    expect(r.filter((x) => x.code === "costMissing").map((x) => [x.type, x.year])).toEqual([["AUFZUG", 2026]]);
  });
  it("Bundesschnitt fasst Wasser und Abwasser zusammen und gilt nicht für WEG", () => {
    const costs = [c(2026, "WASSER", 2000), c(2026, "ENTWAESSERUNG", 1500)]; // 3500/500/12 = 0,583 statt 0,29
    expect(findAnomalies([{ ...base, costs }], now).find((x) => x.code === "benchmark")).toMatchObject({ type: "WASSER_GESAMT", cents: 58, average: 29, money: 1760 });
    expect(findAnomalies([{ ...base, weg: true, costs }], now)).toEqual([]);
  });
  it("Verbrauch: Sprung und Null bei bewohnter Wohnung", () => {
    const u = (year: number, value: number, unitId = "u") => ({ unitId, unit: "EG", type: "WASSER_KALT", year, value, occupied: true });
    const r = findAnomalies([{ ...base, usage: [u(2025, 60), u(2026, 110), u(2025, 40, "v"), u(2026, 0, "v")] }], now);
    expect(r.map((x) => x.code)).toEqual(["usageUp", "usageZero"]);
  });
  it("gleicher Schaden zum dritten Mal", () => {
    const t = (m: string) => ({ title: "Heizung ausgefallen", description: null, unitId: "u", createdAt: new Date(`2026-${m}-01T00:00:00Z`) });
    expect(findAnomalies([{ ...base, tickets: [t("10"), t("11"), t("12")] }], now)[0]).toMatchObject({ code: "repeated", kind: "HEIZUNG", count: 3 });
    expect(findAnomalies([{ ...base, tickets: [t("10"), t("11")] }], now)).toEqual([]);
  });
});

describe("Energie", () => {
  it("rechnet Gas aus dem CO2-Ausstoß zurück und ordnet ein", () => {
    expect(energySource({ energySource: "Erdgas" }).source).toBe("GAS");
    expect(energySource({ energySource: "Heizöl EL" }).source).toBe("OEL");
    expect(energySource({ heating: "FERNWAERME" }).source).toBe("FERNWAERME");
    expect(energySource({}).source).toBe("UNBEKANNT");
    expect(kwhOf(0, 20100, 0.201)).toBe(100000);
    expect(energyClass(180)).toBe("E"); // 150 kWh je m² Nutzfläche
  });
  it("Bericht mit Stufe, Entwicklung und Tipps", () => {
    const y = (year: number, kwh: number) => ({ year, cost: 10000, co2Kg: kwh * 0.201, co2Cost: 1000, kwh });
    const r = energyReport({ area: 500, buildYear: 1970, nonResidential: false, years: [y(2025, 70000), y(2026, 90000)], year: 2026, units: [{ label: "A", area: 50, heat: 100 }, { label: "B", area: 50, heat: 110 }, { label: "C", area: 50, heat: 300 }] });
    expect(r).toMatchObject({ perSqm: 180, class: "E", change: 29 });
    expect(r.co2).toMatchObject({ stage: 6, landlordPct: 50 }); // 36,2 kg/m²
    expect(r.tips.map((t) => t.code)).toEqual(["balance", "ceiling", "windows", "highUnits", "rising"]);
    expect(r.tips.find((t) => t.code === "highUnits")!.units).toBe("C");
  });
  it("ohne Daten keine erfundenen Werte", () => {
    expect(energyReport({ area: 500, buildYear: null, nonResidential: false, years: [], year: 2026, units: [] })).toMatchObject({ perSqm: 0, class: null, co2: null, change: null, tips: [] });
  });
});

describe("Instandhaltungsplan", () => {
  it("Baujahr gilt nur, solange die Lebensdauer nicht um ist", () => {
    const p = maintenancePlan({ buildYear: 2010, area: 1000, hasElevator: false, known: {}, components: [], now });
    expect(p.parts.find((x) => x.kind === "DACH")).toMatchObject({ year: 2010, due: 2050, assumed: true, cost: 160000 });
    expect(p.parts.find((x) => x.kind === "TREPPENHAUS")).toMatchObject({ year: null, due: null }); // 15 Jahre sind um
    expect(p.parts.some((x) => x.kind === "AUFZUG")).toBe(false);
    expect(p.overdue).toEqual([]);
  });
  it("eigene Angaben gehen vor, Überfälliges kommt ins nächste Jahr", () => {
    const p = maintenancePlan({ buildYear: 1960, area: 1000, hasElevator: false, known: { FENSTER: 2005 }, now, components: [{ kind: "HEIZUNG", year: 2000, lifetimeYears: null, cost: 50000, note: null }] });
    expect(p.overdue).toEqual(["HEIZUNG"]);
    expect(p.years[0]).toEqual({ year: 2028, parts: ["HEIZUNG"], total: 50000 });
    expect(p.years.find((y) => y.year === 2035)).toMatchObject({ parts: ["FENSTER"], total: 140000 });
    expect(p).toMatchObject({ total: 190000, perYear: 19000 });
  });
});

describe("Portfolio", () => {
  const unit = (rent: number | null, tenant: string | null = null) => ({ label: "", area: 50, rent, tenant, leaseEnd: null, counts: true });
  const p: PortfolioInput = { id: "p", name: "Haus", city: "", purchasePrice: 200000, units: [unit(500, "A"), unit(500, "B"), unit(500, "C"), unit(500, "D"), unit(null)], arrears: 0, costsOwn: 4000, costsAll: 12000, debtService: 10000, energyValue: null, energyValidUntil: null, dueComponents: [] };
  it("Kennzahlen", () => {
    expect(portfolioRow(p, now)).toMatchObject({ units: 5, empty: 1, vacancy: 0.2, rentYear: 24000, rentPerSqm: 10, costsPerSqm: 4, surplus: 10000, grossYield: 0.12, netYield: 0.1 });
  });
  it("Risiken: Unterdeckung, Klumpen über mehrere Einheiten, Rückstand", () => {
    const r = portfolioRow({ ...p, units: [unit(500, "A"), unit(500, "A"), unit(500, "C")], arrears: 2000, debtService: 20000 }, now);
    expect(r.risks.map((x) => x.code).sort()).toEqual(["arrears", "concentration", "negative"]);
    expect(r.risk).toBe(2);
  });
  it("Gesamtrendite nur über Objekte mit Kaufpreis", () => {
    const rows = [portfolioRow(p, now), portfolioRow({ ...p, id: "q", purchasePrice: null }, now)];
    expect(portfolioTotals(rows, new Map([["p", 200000], ["q", null]]))).toMatchObject({ rentYear: 48000, netYield: 0.1, priced: 1, vacancy: 0.2 });
  });
  it("leeres Objekt teilt nicht durch null", () => {
    expect(portfolioRow({ ...p, units: [] }, now)).toMatchObject({ vacancy: 0, rentPerSqm: null, costsPerSqm: null, rentYear: 0 });
  });
});

describe("Rechtsänderungen", () => {
  const p: LawProperty = { id: "p", name: "Haus", weg: false, homes: 8, commercial: 0, buildYear: 1970, rentCapPercent: 15, source: "GAS", centralHotWater: true, heatingYear: 2015, energyValidUntil: "2035-01-01", oldMeters: false, hasIndexLease: true, hasCableCosts: false, hasLegionellaDate: false, heatingDueBy: 2035 };
  it("ordnet zu und merkt Erledigtes", () => {
    const r = matchLaws([p], new Set(["p|legionella"]), "2027-03-01");
    expect(r.filter((x) => x.open).map((x) => x.key).sort()).toEqual(["co2Price", "indexRent"]);
    expect(r.find((x) => x.key === "legionella")).toMatchObject({ open: 0, properties: [{ id: "p", done: true }] });
  });
  it("jeder Eintrag hat Texte und eine Quelle", () => {
    const law = (de as unknown as { law: Record<string, { title: string; text: string; todo: string }> }).law;
    for (const l of LAWS) {
      expect(l.url).toMatch(/^https:\/\//);
      expect(law[l.key]?.title && law[l.key]?.text && law[l.key]?.todo, l.key).toBeTruthy();
    }
  });
});
