import { describe, expect, it } from "vitest";
import { everyTerm, ibanPart, phoneCore, searchTerms, termsRegExp } from "./search-query";

describe("searchTerms", () => {
  it("trennt an Leerzeichen und Kommas, ohne Doppelte", () => {
    expect(searchTerms("  Müller8,  Vorname8 Müller8 ")).toEqual(["Müller8", "Vorname8"]);
    expect(searchTerms("   ")).toEqual([]);
  });
});

describe("everyTerm", () => {
  it("verlangt jedes Wort in irgendeinem Feld und maskiert Platzhalter", () => {
    const w = everyTerm(["a_b", "c"], (like) => [{ x: like }, { y: like }]);
    expect(w.AND).toHaveLength(2);
    expect(w.AND[0].OR[0]).toEqual({ x: { contains: "a\\_b", mode: "insensitive" } });
  });
});

describe("phoneCore", () => {
  it("erkennt jede Schreibweise", () => {
    for (const q of ["0170 1234567", "+49 170 1234567", "0049 (170) 123-4567", "0170/1234567", "+49 (0)170 1234567"]) expect(phoneCore(q)).toBe("1701234567");
    expect(phoneCore("1234567")).toBe("1234567");
  });
  it("lehnt Text und kurze Zahlen ab", () => {
    expect(phoneCore("Haus 12345")).toBeNull();
    expect(phoneCore("12")).toBeNull();
    expect(phoneCore("+")).toBeNull();
  });
});

describe("ibanPart", () => {
  it("ignoriert Leerzeichen und Kleinschreibung", () => {
    expect(ibanPart("de89 3704 0044")).toBe("DE8937040044");
    expect(ibanPart("0044 0532")).toBe("00440532");
    expect(ibanPart("Müller")).toBeNull();
    expect(ibanPart("12")).toBeNull();
  });
});

describe("termsRegExp", () => {
  it("trifft alle Wörter und maskiert Sonderzeichen", () => {
    expect("Rechnung (Bad) Müller".split(termsRegExp(["(bad)", "müller"])!)).toEqual(["Rechnung ", "(Bad)", " ", "Müller", ""]);
    expect(termsRegExp([])).toBeNull();
  });
});
