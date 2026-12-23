import { describe, it, expect } from "vitest";
import { clampReadings, leaseReadingShares, meterConsumption, periodReadings } from "./meter-split";
import { buildStatement, type UnitInput } from "./statement";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const r = (date: string, value: number) => ({ date: d(date), value });
const A = { id: "A", from: d("2026-01-01"), to: d("2026-06-30") };
const B = { id: "B", from: d("2026-07-01"), to: d("2026-12-31") };

describe("leaseReadingShares (#145)", () => {
  it("Zwischenablesung beim Mieterwechsel teilt den Verbrauch", () => {
    const m = { type: "WAERME", readings: [r("2026-01-01", 100), r("2026-06-30", 180), r("2026-12-31", 200)] };
    const s = leaseReadingShares([m], [A, B])!;
    expect(s.A).toBeCloseTo(0.8);
    expect(s.B).toBeCloseTo(0.2);
  });

  it("ohne Ablesung am Wechsel: null (Zeitanteil wie bisher)", () => {
    const m = { type: "WAERME", readings: [r("2026-01-01", 100), r("2026-12-31", 200)] };
    expect(leaseReadingShares([m], [A, B])).toBeNull();
  });

  it("Ablesung bis 7 Tage neben dem Wechsel zählt, weiter weg nicht", () => {
    const near = { type: "WAERME", readings: [r("2026-01-01", 0), r("2026-07-05", 60), r("2026-12-31", 100)] };
    expect(leaseReadingShares([near], [A, B])!.A).toBeCloseTo(0.6);
    const far = { type: "WAERME", readings: [r("2026-01-01", 0), r("2026-07-20", 60), r("2026-12-31", 100)] };
    expect(leaseReadingShares([far], [A, B])).toBeNull();
  });

  it("Leerstand zwischen den Mietern trägt keiner der beiden", () => {
    const C = { id: "C", from: d("2026-10-01"), to: d("2026-12-31") };
    const m = { type: "WAERME", readings: [r("2026-01-01", 0), r("2026-06-30", 50), r("2026-09-30", 70), r("2026-12-31", 100)] };
    const s = leaseReadingShares([m], [A, C])!;
    expect(s.A).toBeCloseTo(0.5);
    expect(s.C).toBeCloseTo(0.3);
  });

  it("Zählerwechsel am Tag des Mieterwechsels: alter Zähler Mieter A, neuer Mieter B", () => {
    const old = { type: "WAERME", readings: [r("2026-01-01", 100), r("2026-06-30", 160)] };
    const neu = { type: "WAERME", readings: [r("2026-06-30", 0), r("2026-12-31", 40)] };
    const s = leaseReadingShares([old, neu], [A, B])!;
    expect(s.A).toBeCloseTo(0.6);
    expect(s.B).toBeCloseTo(0.4);
  });

  it("ein ganzjähriges Mietverhältnis ohne Wechsel: null", () => {
    const m = { type: "WAERME", readings: [r("2026-01-01", 0), r("2026-06-30", 10), r("2026-12-31", 20)] };
    expect(leaseReadingShares([m], [{ id: "A", from: d("2026-01-01"), to: d("2026-12-31") }])).toBeNull();
  });

  it("Wärme und Warmwasser getrennt, gewichtet nach Verbrauchsanteil", () => {
    const heat = { type: "WAERME", readings: [r("2026-01-01", 0), r("2026-06-30", 300), r("2026-12-31", 300)] };
    const ww = { type: "WASSER_WARM", readings: [r("2026-01-01", 0), r("2026-06-30", 0), r("2026-12-31", 100)] };
    const s = leaseReadingShares([heat, ww], [A, B])!;
    expect(s.A).toBeCloseTo(0.75);
    expect(s.B).toBeCloseTo(0.25);
  });
});

describe("buildStatement mit Zwischenablesung (#145)", () => {
  const unit = (o: Partial<UnitInput> = {}): UnitInput => ({
    id: "u1", label: "W1", area: 50, persons: 1, consumption: 100,
    leases: [{ id: "A", monthsActive: 6, prepayment: 0 }, { id: "B", monthsActive: 6, prepayment: 0 }], ...o,
  });
  const other: UnitInput = { id: "u2", label: "W2", area: 50, persons: 1, consumption: 100, leases: [{ id: "C", monthsActive: 12, prepayment: 0 }] };
  const heating = { id: "h", amount: 1000, method: "CONSUMPTION" as const, umlagefaehig: true, heating: true, consumptionShare: 1 };

  it("Verbrauchskosten nach Ablesung statt Zeitanteil", () => {
    const { lines } = buildStatement([unit({ readingShares: { "": { A: 0.8, B: 0.2 } } }), other], [heating]);
    const a = lines.find((l) => l.leaseId === "A")!;
    const b = lines.find((l) => l.leaseId === "B")!;
    expect(a.allocated).toBe(400);
    expect(b.allocated).toBe(100);
    expect(a.items.find((i) => i.part === "consumption")!.apportion).toBe("reading");
  });

  it("ohne Ablesung weiter hälftig nach Zeitanteil", () => {
    const { lines } = buildStatement([unit(), other], [heating]);
    expect(lines.find((l) => l.leaseId === "A")!.allocated).toBe(250);
    expect(lines.find((l) => l.leaseId === "A")!.items.find((i) => i.part === "consumption")!.apportion).toBe("consumption");
  });

  it("Wasser nach Verbrauch nutzt die Wasserzähler (meterGroup)", () => {
    const water = { id: "w", amount: 300, method: "CONSUMPTION" as const, umlagefaehig: true, meterGroup: "water" };
    const u1 = unit({ consumptionBy: { water: 20 }, readingShares: { water: { A: 0.5, B: 0.5 } } });
    const u2 = { ...other, consumptionBy: { water: 40 } };
    const { lines } = buildStatement([u1, u2], [water]);
    expect(lines.find((l) => l.leaseId === "C")!.allocated).toBe(200);
    expect(lines.find((l) => l.leaseId === "A")!.allocated).toBe(50);
  });
});

describe("Ablesungen am Rand des Abrechnungszeitraums", () => {
  const [start, end] = [d("2025-01-01"), new Date("2025-12-31T23:59:59Z")];
  const used = (...rs: { date: Date; value: number }[]) => periodReadings(rs, start, end).map((x) => x.value);

  it("Stand vom 31.12. des Vorjahres ist der Anfangsstand", () => {
    expect(used(r("2023-12-31", 0), r("2024-12-31", 100), r("2025-12-31", 200), r("2026-12-31", 300))).toEqual([100, 200]);
    expect(meterConsumption([{ readings: periodReadings([r("2024-12-31", 100), r("2025-12-31", 200)], start, end) }])).toBeCloseTo(100, 0);
  });
  it("Ablesung im Zeitraum an der Grenze geht vor, Endstand vom 2.1. zählt", () => {
    expect(used(r("2024-12-28", 90), r("2025-01-01", 100), r("2025-12-31", 200), r("2026-01-02", 201))).toEqual([100, 200]);
    expect(used(r("2025-01-02", 100), r("2026-01-02", 201))).toEqual([100, 201]);
  });
  it("Ablesung im März ersetzt den Anfangsstand vom 31.12. nicht, eine vom Sommer des Vorjahres zählt nicht", () => {
    expect(used(r("2024-12-31", 100), r("2025-03-15", 160), r("2025-12-31", 200))).toEqual([100, 160, 200]);
    expect(used(r("2024-07-01", 50), r("2025-03-15", 160), r("2025-12-31", 200))).toEqual([160, 200]);
  });
  it("Zählerwechsel: alter Zähler mit Vorjahresstand, neuer ab Einbau; ausgebauter Zähler vom Vorjahr zählt nicht", () => {
    const old = { type: "WAERME", readings: periodReadings([r("2024-12-31", 500), r("2025-06-30", 560)], start, end) };
    const neu = { type: "WAERME", readings: periodReadings([r("2025-06-30", 0), r("2025-12-31", 40)], start, end) };
    expect(meterConsumption([old, neu])).toBeCloseTo(100, 0);
    const gone = { type: "WAERME", readings: periodReadings([r("2024-01-01", 0), r("2024-12-20", 900)], start, end) };
    expect(meterConsumption([gone, old, neu])).toBeCloseTo(100, 0);
  });
  it("abweichender Zeitraum Mai bis April", () => {
    expect(periodReadings([r("2025-04-30", 10), r("2025-12-31", 70), r("2026-04-30", 110)], d("2025-05-01"), new Date("2026-04-30T23:59:59Z")).map((x) => x.value)).toEqual([10, 70, 110]);
  });
  it("Mieterwechsel: Vorjahresstand gehört dem ersten Mieter, ohne selbst als Zwischenablesung zu gelten", () => {
    const a = { id: "A", from: d("2025-01-01"), to: d("2025-06-30") }, b = { id: "B", from: d("2025-07-01"), to: end };
    const m = (...rs: { date: Date; value: number }[]) => ({ type: "WAERME", readings: clampReadings(periodReadings(rs, start, end), start, end) });
    const s = leaseReadingShares([m(r("2024-12-31", 100), r("2025-06-30", 180), r("2025-12-31", 200))], [a, b])!;
    expect([s.A, s.B]).toEqual([0.8, 0.2]);
    expect(leaseReadingShares([m(r("2024-12-31", 100), r("2025-12-31", 200))], [a, b])).toBeNull();
    expect(leaseReadingShares([m(r("2024-12-31", 100), r("2025-12-31", 200))], [{ id: "A", from: start, to: end }])).toBeNull();
  });
});
