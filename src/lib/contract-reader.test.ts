import { describe, expect, it } from "vitest";
import { compareWithLease, contractHints, contractSchema, noticeDates, readContractByRules } from "./contract-reader";
import { checkInvoice, findContractor, readInvoice, type InvoiceFacts } from "./invoice-check";

const RENT = `Mietvertrag über Wohnraum
zwischen Verwaltung Beispiel GmbH (Vermieter)
Mieter: Eva Muster, Tom Muster
Wohnung: Lindenstraße 5, 2. OG links
Die Wohnfläche beträgt 72,50 m². Die Wohnung wird von 2 Personen bewohnt.
§ 2 Das Mietverhältnis beginnt am 1. April 2024 und läuft auf unbestimmte Zeit.
§ 3 Die Grundmiete beträgt monatlich 1.050,00 EUR. Die Betriebskostenvorauszahlung beträgt monatlich 210,00 EUR.
Die Miete ist als Indexmiete vereinbart und richtet sich nach dem Verbraucherpreisindex.
§ 4 Der Mieter leistet eine Kaution in Höhe von 3.500,00 EUR.
§ 5 Die Kündigungsfrist beträgt drei Monate zum Monatsende.
§ 6 Schönheitsreparaturen sind vom Mieter in Küche und Bad spätestens alle drei Jahre auszuführen.
§ 7 Kleinreparaturen trägt der Mieter bis zu 150,00 EUR je Einzelfall.
§ 8 Tierhaltung ist untersagt.
`;

describe("Mietvertrag lesen", () => {
  const c = readContractByRules(RENT);
  it("Eckdaten", () => {
    expect(c).toMatchObject({ kind: "MIETE", partner: "Eva Muster", subject: "Lindenstraße 5, 2. OG links", start: "2024-04-01", end: "", rentCold: 1050, prepayment: 210, deposit: 3500, noticeMonths: 3, area: 72.5, persons: 2, indexed: true, stepped: false });
  });
  it("Klauseln mit Fundstelle", () => {
    expect(c.clauses.map((x) => x.kind)).toEqual(expect.arrayContaining(["INDEX", "KUENDIGUNG", "KAUTION", "KLEINREPARATUR", "SCHOENHEIT", "TIERE", "BETRIEBSKOSTEN"]));
    expect(c.clauses.find((x) => x.kind === "TIERE")!.quote).toContain("Tierhaltung ist untersagt");
  });
  it("Hinweise", () => {
    expect(contractHints(c).sort()).toEqual(["depositHigh", "petBan", "rigidRenovation", "smallRepairsHigh"]);
  });
  it("Abgleich zeigt nur echte Abweichungen", () => {
    const same = { rentCold: 1050, prepayment: 210, deposit: 3500, start: "2024-04-01", end: "", noticeMonths: 3, area: 72.5, indexed: true };
    expect(compareWithLease(c, same)).toEqual([]);
    expect(compareWithLease(c, { ...same, rentCold: 1000, indexed: false })).toEqual([{ field: "rentCold", contract: 1050, stored: 1000 }, { field: "indexed", contract: true, stored: false }]);
  });
  it("verneinte Klausel gilt nicht als vereinbart", () => {
    expect(readContractByRules("Mietvertrag. Eine Indexmiete wird nicht vereinbart. Die Kaltmiete beträgt 500 EUR.")).toMatchObject({ indexed: false, rentCold: 500 });
  });
});

describe("Vertragspartner in üblichen Schreibweisen", () => {
  it.each([
    ["Mietvertrag\nzwischen Vermieter Muster GmbH und Mieter Max Schneider\nKaltmiete 500,00 €", "Max Schneider"],
    ["Mietvertrag\nMuster GmbH, nachfolgend Vermieter genannt\nund\nEva Beispiel, nachfolgend Mieter genannt\nKaltmiete 500,00 €", "Eva Beispiel"],
    ["Mietvertrag zwischen Muster GmbH und Frau Eva Beispiel, Musterweg 1", "Eva Beispiel"],
  ])("%#", (text, partner) => expect(readContractByRules(text).partner).toBe(partner));
});

describe("Dienstleistungsvertrag", () => {
  const c = readContractByRules("Wartungsvertrag\nAuftragnehmer: Aufzug Beispiel GmbH\nDer Vertrag beginnt am 01.01.2025 und endet am 31.12.2026. Die Vergütung beträgt jährlich 1.480,00 EUR. Der Vertrag verlängert sich stillschweigend um jeweils ein Jahr, wenn er nicht mit einer Kündigungsfrist von drei Monaten zum Ablauf gekündigt wird.");
  it("Laufzeit, Frist, Verlängerung", () => {
    expect(c).toMatchObject({ kind: "DIENSTLEISTUNG", partner: "Aufzug Beispiel GmbH", start: "2025-01-01", end: "2026-12-31", yearlyAmount: 1480, noticeMonths: 3, renewalMonths: 12 });
    expect(contractHints(c)).toEqual(["autoRenew"]);
  });
  it("letzter Kündigungstag, nach Ablauf für das nächste Laufzeitende", () => {
    const f = (s: string) => { const r = noticeDates(c, new Date(s)); return [r.end!.toISOString().slice(0, 10), r.noticeBy!.toISOString().slice(0, 10)]; };
    expect(f("2026-09-30T12:00:00Z")).toEqual(["2026-12-31", "2026-09-30"]);
    expect(f("2026-10-01T00:00:00Z")).toEqual(["2027-12-31", "2027-09-30"]);
    expect(noticeDates({ end: "", noticeMonths: 3, renewalMonths: null }, new Date())).toEqual({ end: null, noticeBy: null });
  });
});

it("Schema verträgt unsaubere KI-Antworten", () => {
  const c = contractSchema.parse({ kind: "Mietvertrag", rentCold: "1.050,00 €", start: "01.04.2024", noticeMonths: "3", deposit: null, clauses: [{ kind: "TIERE", quote: "x" }, { kind: "UNSINN", quote: "y" }] });
  expect(c).toMatchObject({ kind: "SONSTIGES", rentCold: 1050, start: "2024-04-01", noticeMonths: 3, deposit: null, partner: "", clauses: [{ kind: "TIERE", quote: "x" }] });
});

describe("Rechnungen", () => {
  const firms = [{ id: "c1", name: "Beispiel Sanitär GmbH", bankName: null, email: "info@beispiel-sanitaer.example" }, { id: "c2", name: "Elektro Test", bankName: null, email: "a@gmail.com" }];
  const TEXT = "Beispiel Sanitär GmbH\nRechnung Nr. 2026-118\nRechnungsdatum: 12.11.2026\nReparatur Leitung\nNetto 1.000,00 €\nMwSt 190,00 €\nGesamtbetrag 1.190,00 €\nIBAN DE02 1203 0000 0000 2020 51";
  it("liest Firma, Nummer, Datum, Betrag, IBAN", () => {
    expect(readInvoice("d1", TEXT, firms)).toEqual({ id: "d1", contractorId: "c1", company: "Beispiel Sanitär GmbH", number: "2026-118", date: "2026-11-12", total: 1190, iban: "DE02120300000000202051", type: "INSTANDHALTUNG", year: 2026 });
    expect(findContractor("Rechnung von irgendwem, b@gmail.com", firms)).toBeNull();
  });
  const inv = readInvoice("d1", TEXT, firms);
  const other = (x: Partial<InvoiceFacts>): InvoiceFacts => ({ ...inv, id: "d0", number: "2026-100", date: "2026-05-01", total: 800, ...x });
  const ctx = { others: [], offers: [], costsBefore: {}, costsNow: {} };
  it("findet Doppelte und eine neue Bankverbindung", () => {
    expect(checkInvoice(inv, { ...ctx, others: [other({ number: "2026-118", total: 1190 })] })[0]).toMatchObject({ code: "duplicate", otherId: "d0", level: 2 });
    expect(checkInvoice(inv, { ...ctx, others: [other({ iban: "DE99999999999999999999" })] }).map((x) => x.code)).toEqual(["newIban", "lastInvoice"]);
  });
  it("vergleicht mit dem Angebot derselben Firma", () => {
    expect(checkInvoice(inv, { ...ctx, offers: [{ ticket: "Rohr", contractorId: "c1", amount: 1000 }, { ticket: "Fremd", contractorId: "c2", amount: 1190 }] })).toEqual([{ level: 2, code: "offer", ticket: "Rohr", offer: 1000, diff: 190 }]);
  });
  it("vergleicht mit dem Vorjahr und meldet Unlesbares", () => {
    expect(checkInvoice({ ...inv, type: "MUELL" }, { ...ctx, costsBefore: { MUELL: 1000 }, costsNow: { MUELL: 1190 } })).toEqual([{ level: 1, code: "previousYear", type: "MUELL", before: 1000, now: 1190, pct: 19 }]);
    expect(checkInvoice({ ...inv, total: null }, ctx)).toEqual([{ level: 1, code: "unreadable" }]);
  });
});
