import { describe, expect, it } from "vitest";
import { lastPeriod, parsePeriod, recentPeriods } from "./report-period";
const d = (s: string) => new Date(`${s}T00:00:00Z`);
describe("Berichtszeitraum", () => {
  it("letztes Quartal, auch über den Jahreswechsel", () => {
    expect(lastPeriod("QUARTERLY", d("2027-01-01"))!.key).toBe("2026-Q4");
    expect(lastPeriod("QUARTERLY", d("2027-04-01"))!.key).toBe("2027-Q1");
    expect(lastPeriod("QUARTERLY", d("2027-12-31"))!.key).toBe("2027-Q3");
    expect(lastPeriod("YEARLY", d("2027-01-01"))!.key).toBe("2026");
    expect(lastPeriod("NONE", d("2027-01-01"))).toBeNull();
  });
  it("Grenzen einschließlich", () => {
    expect(parsePeriod("2024-Q1")).toMatchObject({ from: d("2024-01-01"), to: d("2024-03-31") });
    expect(parsePeriod("2024-Q5")).toBeNull();
    expect(recentPeriods(d("2027-02-10"))).toEqual(["2026-Q4", "2026-Q3", "2026-Q2", "2026-Q1", "2026", "2025"]);
  });
});
