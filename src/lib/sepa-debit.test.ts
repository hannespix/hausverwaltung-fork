import { describe, expect, it } from "vitest";
import { sepaText, toPain008 } from "./adapters/sepa";
import { creditorProblems, isValidCreditorId, isValidIban, nextCollectionDate, parseCollectionDate, planDebit, type DebitCharge, type DebitMandate } from "./sepa-debit";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const IBAN = "DE89370400440532013000";
const TODAY = d("2026-03-02");
const COLLECT = d("2026-03-04");
const charge = (o: Partial<DebitCharge> = {}): DebitCharge =>
  ({ group: "l1", label: "Haus · EG", personIds: ["a", "b"], period: d("2026-03-01"), dueDate: d("2026-03-03"), open: 700, ...o });
const mandate = (o: Partial<DebitMandate> = {}): DebitMandate =>
  ({ personId: "a", iban: IBAN, mandateRef: "M-1", signedDate: d("2024-05-01"), active: true, debtorName: "Eva Beck", ...o });

describe("Prüfziffern", () => {
  it("IBAN", () => {
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("AT611904300234573201")).toBe(true);
    for (const bad of ["DE00000000000000000000", "DE89370400440532013001", "DE8937040044053201300", "", null]) expect(isValidIban(bad)).toBe(false);
  });
  it("Gläubiger-ID, Geschäftsbereichskennung beliebig", () => {
    expect(isValidCreditorId("DE98ZZZ09999999999")).toBe(true);
    expect(isValidCreditorId("DE98ABC09999999999")).toBe(true);
    for (const bad of ["DE00ZZZ00000000000", "DE98ZZZ0999999999", "", null]) expect(isValidCreditorId(bad)).toBe(false);
    expect(creditorProblems({ name: " ", iban: "", id: "" })).toEqual(["creditorName", "creditorIban", "creditorId"]);
    expect(creditorProblems({ name: "HV", iban: IBAN, id: "DE98ZZZ09999999999" })).toEqual([]);
  });
});

describe("Einzugstag", () => {
  it("übernächster Tag, Wochenende und Feiertage übersprungen", () => {
    expect(nextCollectionDate(TODAY)).toEqual(COLLECT);
    expect(nextCollectionDate(d("2026-04-01"))).toEqual(d("2026-04-07")); // Karfreitag bis Ostermontag
  });
  it("eigenes Datum: Bankarbeitstag ab morgen", () => {
    expect(parseCollectionDate("2026-03-03", TODAY)).toEqual(d("2026-03-03"));
    for (const bad of ["2026-03-02", "2026-03-07", "2025-03-03", "morgen", "2026-13-01"]) expect(parseCollectionDate(bad, TODAY)).toBeNull();
  });
});

describe("Einzüge bilden", () => {
  it("zwei Mieter mit Mandat: die Miete wird nur einmal eingezogen, über das jüngste Mandat", () => {
    const { entries, total } = planDebit([charge()], [mandate(), mandate({ personId: "b", mandateRef: "M-2", signedDate: d("2025-01-01") })], COLLECT, TODAY);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ mandateRef: "M-2", signedDate: "2025-01-01", amount: 700, reference: "Haus · EG 03/2026" });
    expect(total).toBe(700);
  });
  it("nur Fälliges und Offenes, je Vertrag eine Summe", () => {
    const { entries } = planDebit(
      [charge(), charge({ period: d("2026-02-01"), dueDate: d("2026-02-03"), open: 0.1 }), charge({ period: d("2026-04-01"), dueDate: d("2026-04-03") }), charge({ open: 0 }), charge({ open: -20 })],
      [mandate()], COLLECT, TODAY);
    expect(entries.map((e) => [e.amount, e.reference])).toEqual([[700.1, "Haus · EG 02/2026, 03/2026"]]);
  });
  it("ohne aktives Mandat kein Einzug; unbrauchbare Mandate werden genannt", () => {
    expect(planDebit([charge()], [mandate({ active: false })], COLLECT, TODAY)).toEqual({ entries: [], skipped: [], total: 0 });
    expect(planDebit([charge()], [mandate({ iban: "DE00" })], COLLECT, TODAY).skipped[0].reason).toBe("iban");
    expect(planDebit([charge()], [mandate({ signedDate: d("2026-03-05") })], COLLECT, TODAY).skipped[0].reason).toBe("signed");
  });
  it("ein Mandat, zwei Verträge: zwei Einzüge mit eigener Kennung", () => {
    const { entries } = planDebit([charge(), charge({ group: "l2" })], [mandate()], COLLECT, TODAY);
    expect(new Set(entries.map((e) => e.endToEndId)).size).toBe(2);
  });
});

describe("pain.008.001.08", () => {
  const xml = toPain008(planDebit([charge({ open: 0.1 }), charge({ group: "l2", open: 0.2 })], [mandate({ debtorName: "Müller & Söhne <x>" })], COLLECT, TODAY).entries, {
    creditorName: "Hausverwaltung Grün", creditorIban: IBAN, creditorId: "DE98ZZZ09999999999", msgId: "M", createdAt: "2026-03-02T10:00:00", collectionDate: "2026-03-04",
  });
  it("Pflichtangaben vorhanden, keine Platzhalter", () => {
    expect(xml).toContain("pain.008.001.08");
    expect(xml).toContain("<ReqdColltnDt>2026-03-04</ReqdColltnDt>");
    expect(xml).toContain("<DtOfSgntr>2024-05-01</DtOfSgntr>");
    expect(xml).toContain("<CtrlSum>0.30</CtrlSum>");
    expect(xml).not.toContain("DE00");
  });
  it("Reihenfolge der Elemente wie im Schema", () => {
    const order = ["<PmtInfId>", "<PmtMtd>", "<PmtTpInf>", "<ReqdColltnDt>", "<Cdtr>", "<CdtrAcct>", "<CdtrAgt>", "<ChrgBr>", "<CdtrSchmeId>", "<DrctDbtTxInf>"].map((x) => xml.indexOf(x));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
  });
  it("nur erlaubte Zeichen, gekürzt", () => {
    expect(xml).toContain("<Nm>Mueller Soehne x</Nm>");
    expect(sepaText("Łódź · Straße é", 35)).toBe("odz - Strasse e");
    expect(sepaText("x".repeat(200), 140)).toHaveLength(140);
  });
});
