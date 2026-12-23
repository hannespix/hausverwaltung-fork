import { describe, expect, it } from "vitest";
import { allocateOldestFirst, toCents } from "./payment-allocation";

const charges = [
  { id: "jan", openCents: 85010 },
  { id: "feb", openCents: 0 },
  { id: "mar", openCents: 90000 },
];

describe("allocateOldestFirst", () => {
  it("tilgt die älteste Forderung zuerst, bezahlte bleiben außen vor", () => {
    expect(allocateOldestFirst(100000, charges)).toEqual({
      allocations: [{ chargeId: "jan", cents: 85010 }, { chargeId: "mar", cents: 14990 }],
      restCents: 0,
    });
  });
  it("lässt den Rest als Überzahlung stehen", () => {
    expect(allocateOldestFirst(200000, charges).restCents).toBe(24990);
    expect(allocateOldestFirst(5000, [])).toEqual({ allocations: [], restCents: 5000 });
  });
  it("verliert keinen Cent", () => {
    const many = Array.from({ length: 37 }, (_, i) => ({ id: String(i), openCents: 1 + ((i * 7919) % 12345) }));
    for (const amount of [1, 33, 99999, 1234567]) {
      const p = allocateOldestFirst(amount, many);
      expect(p.allocations.reduce((s, a) => s + a.cents, 0) + p.restCents).toBe(amount);
      for (const a of p.allocations) expect(a.cents).toBeLessThanOrEqual(many.find((c) => c.id === a.chargeId)!.openCents);
    }
  });
  it("nimmt keine negativen Beträge", () => {
    expect(allocateOldestFirst(-5, charges)).toEqual({ allocations: [], restCents: 0 });
  });
});

describe("toCents", () => {
  it("rundet Gleitkomma-Reste weg", () => {
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(1234.56)).toBe(123456);
    expect(toCents(19.99)).toBe(1999);
  });
});
