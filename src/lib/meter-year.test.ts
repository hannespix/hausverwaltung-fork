import { describe, expect, it } from "vitest";
import { yearUsage } from "./meter-year";
const r = (...x: [string, number][]) => x.map(([d, value]) => ({ date: new Date(`${d}T00:00:00Z`), value }));
describe("Jahresverbrauch", () => {
  it("Ablesung zum Jahreswechsel, egal ob 31.12. oder 1.1.", () => {
    expect(yearUsage(r(["2025-01-01", 100], ["2026-01-01", 465]), 2025)).toBe(365);
    expect(yearUsage(r(["2024-12-31", 100], ["2025-12-31", 465]), 2025)).toBe(365);
  });
  it("teilt über den Jahreswechsel hinweg auf", () => {
    expect(yearUsage(r(["2024-07-01", 0], ["2025-07-01", 365], ["2026-07-01", 1095]), 2025)).toBeCloseTo(181 + 184 * 2, 0);
  });
  it("nicht belegte Jahre und Rücksprünge ergeben null", () => {
    expect(yearUsage(r(["2025-01-01", 100], ["2025-06-01", 200]), 2025)).toBeNull();
    expect(yearUsage(r(["2025-01-01", 900], ["2025-12-31", 20]), 2025)).toBeNull();
    expect(yearUsage([], 2025)).toBeNull();
  });
});
