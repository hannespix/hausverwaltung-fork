import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { isFirebird, openFirebird } from "./firebird";
import { databaseBytes, openDatabase } from "./migrate-firebird";
import { joinTables } from "./migrate-join";
import { zipStore } from "./zip";

// testdata/firebird.fdb.gz: mit Firebird 4 erzeugt, erfundene Daten (30 Häuser, 600 Wohnungen, 595 Mieter)
const bytes = new Uint8Array(gunzipSync(readFileSync(path.join(__dirname, "testdata/firebird.fdb.gz"))));

describe("Firebird lesen", () => {
  const db = openFirebird(bytes);
  it("Tabellen, Spalten und Zeilenzahlen", () => {
    expect(isFirebird(bytes)).toBe(true);
    expect(db.version).toBe("Firebird 4");
    expect(db.tables.map((t) => [t.name, t.rowCount])).toEqual([["BEWOHNER", 595], ["OBJEKTE", 30], ["WOHNUNG", 600]]);
    expect(db.tables[1].columns).toContainEqual({ name: "STRASSE", type: "VARCHAR(80)" });
  });
  it("Werte: Umlaute, Beträge, Datum, lange Texte", () => {
    const t = db.tables[0].columns.map((c) => c.name);
    const r = db.read("BEWOHNER", 1)[0];
    const v = (n: string) => r[t.indexOf(n)];
    expect(v("VORNAME")).toBe("Jörg1");
    expect(v("NAME")).toBe("Weiß-1");
    expect(v("KALTMIETE")).toBe(501.01);
    expect(v("EINZUG")).toBe("2002-02-15");
    expect(v("NOTIZ")).toContain("€");
    expect(v("BILD")).toBeNull();
    expect(db.damaged()).toBe(0);
  });
  it("abgeschnittene Datei: Fehler oder Hinweis, nie still weniger Daten", () => {
    let damaged = 0;
    try {
      damaged = openDatabase(bytes.slice(0, 1_200_000)).damaged;
    } catch {
      damaged = 1;
    }
    expect(damaged).toBeGreaterThan(0);
  });
});

describe("Tabellen verknüpfen", () => {
  it("Mieter, Wohnung und Objekt werden eine Liste, auch leere Wohnungen", () => {
    const [list, ...rest] = openDatabase(bytes).joined;
    expect(rest).toEqual([]);
    expect(list.links).toEqual(["BEWOHNER → WOHNUNG", "WOHNUNG → OBJEKTE"]);
    expect(list.rows).toHaveLength(601);
    const col = (f: keyof typeof list.mapping) => list.rows[1][list.mapping[f]!];
    expect([col("propertyName"), col("propertyStreet"), col("propertyZip"), col("unitLabel"), col("area")]).toEqual(["Haus 1 Müllerstraße", "Müllerstraße 1", "79001", "1. OG links", "41.01"]);
    expect([col("lastName"), col("firstName"), col("leaseStart"), col("rentCold"), col("prepayNk"), col("deposit")]).toEqual(["Weiß-1", "Jörg1", "2002-02-15", "501.01", "101.5", "1500"]);
  });

  it("andere Namen, Beträge als Zeilen, gleiche Bezeichnungen, Hausnummer getrennt, Eigentümer", () => {
    const joined = joinTables(
      [
        { name: "T_LIEGENSCHAFT", rows: [["ID", "Bezeichnung", "Strasse", "HausNr", "PLZ", "Ort"], ["1", "Lindenhof", "Lindenweg", "4", "50667", "Köln"], ["2", "Lindenhof", "Ulmenweg", "9a", "50667", "Köln"]] },
        { name: "T_EINHEIT", rows: [["ID", "LiegenschaftID", "Bezeichnung", "Qm"], ["10", "1", "EG links", "55"], ["11", "1", "EG links", "60"], ["12", "2", "EG links", "70"]] },
        { name: "T_MIETER", rows: [["ID", "EinheitID", "Nachname", "Vorname", "Mietbeginn"], ["100", "10", "Muster", "Eva", "2020-01-01"], ["101", "11", "Probe", "Jan", "2021-01-01"]] },
        { name: "T_EIGENTUEMER", rows: [["ID", "EinheitID", "Nachname", "Vorname"], ["7", "12", "Beispiel", "Kim"]] },
        { name: "T_MIETBETRAG", rows: [["MieterID", "Art", "Betrag", "GueltigAb"], ["100", "Kaltmiete", "500", "2020-01-01"], ["100", "Kaltmiete", "550", "2024-01-01"], ["100", "Kaltmiete", "600", "2099-01-01"], ["100", "Nebenkosten", "120", "2020-01-01"], ["101", "Kaltmiete", "650", "2021-01-01"]] },
      ],
      "2026-12-23",
    );
    const [tenants, owners] = joined;
    const get = (t: typeof tenants, r: number, f: keyof typeof tenants.mapping) => t.rows[r][t.mapping[f]!];
    expect([get(tenants, 1, "rentCold"), get(tenants, 1, "prepayNk"), get(tenants, 2, "rentCold")]).toEqual(["550", "120", "650"]);
    // zwei Wohnungen „EG links“ im selben Haus und zwei Häuser „Lindenhof“ bleiben getrennt
    expect([get(tenants, 1, "unitLabel"), get(tenants, 2, "unitLabel")]).toEqual(["EG links", "EG links (2)"]);
    expect([get(tenants, 1, "propertyName"), get(tenants, 3, "propertyName")]).toEqual(["Lindenhof", "Lindenhof (2)"]);
    expect(get(tenants, 1, "propertyStreet")).toBe("Lindenweg 4");
    expect([owners.kind, get(owners, 1, "personType"), get(owners, 1, "lastName")]).toEqual(["owners", "Eigentümer", "Beispiel"]);
  });

  it("nichts erfinden: ohne passende Verweise keine Liste", () => {
    expect(joinTables([{ name: "A", rows: [["X"], ["1"]] }, { name: "B", rows: [["Y"], ["2"]] }])).toEqual([]);
  });
});

describe("Datei öffnen", () => {
  it("Datenbank aus einem ZIP", async () => {
    const zip = zipStore([{ name: "Daten/WINCASA2020.FDB", data: bytes }]);
    expect((await databaseBytes(new Blob([new Uint8Array(zip)]))).length).toBe(bytes.length);
  });
  it("Sicherungen werden erklärt, nicht geöffnet", async () => {
    const zip = new Uint8Array(zipStore([{ name: "sicherung.fbk", data: new Uint8Array(20) }]));
    await expect(databaseBytes(new Blob([zip]))).rejects.toMatchObject({ code: "backup" });
    const locked = new Uint8Array(zip);
    const central = Buffer.from(locked).indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    locked[central + 8] |= 1;
    await expect(databaseBytes(new Blob([locked]))).rejects.toMatchObject({ code: "locked" });
    await expect(databaseBytes(new Blob([new Uint8Array(2000)]))).rejects.toMatchObject({ code: "backup" });
    await expect(databaseBytes(new Blob([new Uint8Array(2000).fill(65)]))).rejects.toMatchObject({ code: "unknown" });
  });
});
