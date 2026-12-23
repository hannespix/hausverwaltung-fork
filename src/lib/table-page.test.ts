import { describe, expect, it } from "vitest";
import { pageOf, tablePage } from "./table-page";

const rows = Array.from({ length: 120 }, (_, i) => ({
  sort: { n: i },
  search: `Wohnung ${i} Müller`,
  filter: { status: i % 2 ? "active" : "ended" },
}));

describe("tablePage", () => {
  it("liefert die aktuelle Seite in Standardsortierung", () => {
    const p = tablePage(rows, { page: "2" }, { defaultSort: "n:desc" });
    expect(p).toMatchObject({ visible: 120, total: 120, page: 2, pages: 3 });
    expect(p.idx).toHaveLength(50);
    expect(p.idx[0]).toBe(69);
  });
  it("filtert mit Vorauswahl, * hebt sie auf", () => {
    expect(tablePage(rows, {}, { filterDefaults: { status: "active" } }).visible).toBe(60);
    expect(tablePage(rows, { "f.status": "*" }, { filterDefaults: { status: "active" } }).visible).toBe(120);
  });
  it("sucht über alle Zeilen, nicht nur die Seite", () => {
    expect(tablePage(rows, { q: "wohnung 119" }).idx).toEqual([119]);
  });
  it("all=1 liefert alle Treffer, matches immer", () => {
    expect(tablePage(rows, { all: "1" }).idx).toHaveLength(120);
    expect(tablePage(rows, {}).matches).toHaveLength(120);
    expect(tablePage([], { all: "1" })).toMatchObject({ idx: [], page: 1, pages: 1 });
  });
});

describe("pageOf", () => {
  it("begrenzt auf den Bereich", () => {
    expect(pageOf("99", 120, 50)).toEqual({ page: 3, pages: 3 });
    expect(pageOf("-1", 120, 50)).toEqual({ page: 1, pages: 3 });
    expect(pageOf("x", 0, 50)).toEqual({ page: 1, pages: 1 });
  });
});
