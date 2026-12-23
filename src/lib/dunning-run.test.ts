import { describe, expect, it } from "vitest";
import { collectiveLetterBody, collectiveTitle, collectiveTotal, nextDunning, planDunning } from "./dunning-run";

const now = new Date("2026-12-24T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);

describe("nextDunning", () => {
  it("erste Stufe sofort, weitere erst nach 14 Tagen, höchstens Stufe 3", () => {
    expect(nextDunning({ level: 0, lastDunning: null }, now)).toEqual({ level: 1, due: true, from: null });
    expect(nextDunning({ level: 1, lastDunning: ago(14) }, now)).toMatchObject({ level: 2, due: true });
    expect(nextDunning({ level: 1, lastDunning: ago(13) }, now)).toEqual({ level: 2, due: false, from: new Date("2026-12-25T12:00:00Z") });
    expect(nextDunning({ level: 3, lastDunning: ago(99) }, now)).toEqual({ level: 3, due: false, from: null });
  });
});

describe("planDunning", () => {
  it("nimmt nur die Posten, die jetzt dran sind", () => {
    const p = planDunning([{ id: "a", level: 1, lastDunning: ago(20) }, { id: "b", level: 0, lastDunning: null }, { id: "c", level: 1, lastDunning: ago(3) }], now);
    expect(p.items).toEqual([{ id: "a", level: 2 }, { id: "b", level: 1 }]);
    expect(p.level).toBe(2);
    expect(p.from).toBeNull();
  });
  it("nennt den frühesten nächsten Termin, wenn nichts dran ist", () => {
    const p = planDunning([{ id: "a", level: 1, lastDunning: ago(3) }, { id: "b", level: 1, lastDunning: ago(10) }], now);
    expect(p.items).toEqual([]);
    expect(p.from).toEqual(new Date("2026-12-28T12:00:00Z"));
  });
});

describe("gemeinsamer Brief", () => {
  const input = {
    level: 2, propertyName: "Haus A", unitLabel: "EG links", renterName: "Eva Muster", tenantName: "Verwaltung", fee: 2.5, iban: "DE1", holder: "Verwaltung",
    positions: [
      { label: "Miete", period: new Date("2026-10-01"), dueDate: new Date("2026-10-03"), open: 850.1 },
      { label: "Miete", period: new Date("2026-11-01"), dueDate: new Date("2026-11-03"), open: 0.2 },
    ],
  };
  it("listet alle Posten und rechnet centgenau", () => {
    expect(collectiveTotal(input)).toBe(852.8);
    const body = collectiveLetterBody(input);
    expect(body.match(/fällig/g)).toHaveLength(2);
    expect(body).toContain("Mahngebühr");
    expect(body).toMatch(/Gesamtbetrag: 852,80/);
    expect(body).toContain("DE1 (Verwaltung), Verwendungszweck: Haus A EG links");
  });
  it("Titel nach Stufe", () => {
    expect(collectiveTitle(1)).toBe("Zahlungserinnerung");
    expect(collectiveTitle(3)).toBe("3. Mahnung");
  });
});
