import { describe, expect, it } from "vitest";
import { addMonths, iso, readAmount, readDate, readEmail, readPhone } from "./text-read";
import { extractJson } from "./ai-json";
import { easter, isHoliday } from "./holidays";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("Angaben aus Text", () => {
  it("liest Datumsangaben", () => {
    expect(["1.4.2027", "01.04.27", "1. April 2027", "2027-04-01"].map((s) => iso(readDate(s)!))).toEqual(Array(4).fill("2027-04-01"));
    expect(readDate("31.02.2027")).toBeNull();
    expect(readDate("Wohnung 3.2")).toBeNull();
  });
  it("liest Beträge in deutscher Schreibweise", () => {
    expect(["1.234,56 €", "1.500", "850,-", "12.50", "1.234.567,8", "€"].map(readAmount)).toEqual([1234.56, 1500, 850, 12.5, 1234567.8, null]);
  });
  it("rechnet Monate ohne Überlauf", () => {
    expect(iso(addMonths(d("2027-01-31"), 1))).toBe("2027-02-28");
    expect(iso(addMonths(d("2027-03-31"), -1))).toBe("2027-02-28");
  });
  it("findet E-Mail und Telefon", () => {
    expect(readEmail("Mail: max.m@example.org.")).toBe("max.m@example.org");
    expect(readPhone("Tel. 0341 / 123 45-67, danke")).toBe("0341 / 123 45-67");
  });
});

describe("extractJson", () => {
  it("holt JSON aus Code-Block und Fließtext", () => {
    expect(extractJson('Hier:\n```json\n{"a":[1,2]}\n```\nFertig {ok}')).toEqual({ a: [1, 2] });
    expect(extractJson("[1]")).toEqual([1]);
    expect(extractJson("kein JSON")).toBeNull();
    expect(extractJson('{"a": 1')).toBeNull();
  });
});

describe("Feiertage", () => {
  it("kennt Ostern und die davon abhängigen Tage", () => {
    expect([2024, 2025, 2026, 2027].map((y) => iso(easter(y)))).toEqual(["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28"]);
    expect(["2027-03-26", "2027-03-29", "2027-05-06", "2027-05-17", "2027-10-03"].every((x) => isHoliday(d(x)))).toBe(true);
    expect(isHoliday(d("2027-03-30"))).toBe(false);
  });
});
