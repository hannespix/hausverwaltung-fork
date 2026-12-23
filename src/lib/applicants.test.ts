import { describe, expect, it } from "vitest";
import { parseInquiry, scoreApplicant, type ApplicantInput } from "./applicants";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const a = (x: Partial<ApplicantInput>): ApplicantInput => ({ persons: null, netIncome: null, moveIn: null, email: null, phone: null, documentsOk: false, status: "NEU", ...x });
const unit = { warm: 900, area: 60, free: d("2027-04-01") };

describe("Vorauswahl", () => {
  it("volle Punktzahl bei passenden Angaben", () => {
    const r = scoreApplicant(a({ persons: 2, netIncome: 3000, moveIn: d("2027-04-01"), email: "x@example.org", documentsOk: true }), unit);
    expect(r.score).toBe(40 + 25 + 20 + 8 + 7);
    expect(r.reasons.every((x) => x.ok === true)).toBe(true);
  });
  it("offene Angaben sind offen, nicht schlecht", () => {
    const r = scoreApplicant(a({}), unit);
    expect(r.score).toBe(0);
    expect(r.reasons.every((x) => x.ok === null)).toBe(true);
  });
  it("Miete über 40 % des Einkommens fällt auf", () => {
    expect(scoreApplicant(a({ netIncome: 1800 }), unit).reasons[0]).toEqual({ code: "income", ok: false, pct: 50 });
  });
  it("bewertet nur sachliche Angaben: Name und Nachricht sind gar nicht Teil der Eingabe", () => {
    const base = a({ persons: 2, netIncome: 3000 });
    expect(scoreApplicant({ ...base, lastName: "A", message: "x" } as ApplicantInput, unit)).toEqual(scoreApplicant({ ...base, lastName: "B" } as ApplicantInput, unit));
  });
});

describe("Anfrage lesen", () => {
  it("Fließtext", () => {
    expect(parseInquiry("Guten Tag,\nmein Name ist Eva Muster-Klein. Wir sind 3 Personen und suchen ab 1. Mai 2027. Unser Haushaltsnettoeinkommen liegt bei 3.450 Euro.\nTel. 0171 2345678, eva@example.org\n\nViele Grüße\nEva Muster-Klein")).toEqual({
      firstName: "Eva", lastName: "Muster-Klein", email: "eva@example.org", phone: "0171 2345678", persons: 3, netIncome: 3450, moveIn: "2027-05-01",
    });
  });
  it("Formular eines Portals", () => {
    const r = parseInquiry("Name: Tom Beispiel\nE-Mail: tom@example.org\nPersonenzahl: 1\nEinzug: 01.06.2027\n");
    expect([r.firstName, r.lastName, r.persons, r.moveIn]).toEqual(["Tom", "Beispiel", 1, "2027-06-01"]);
  });
  it("Personenzahl in Worten", () => {
    expect(parseInquiry("Wir sind zu fünft.").persons).toBe(5);
    expect(parseInquiry("Meine Frau und ich ziehen zu zweit ein.").persons).toBe(2);
  });
  it("Einkommen ohne hinterlegte Miete ist kein fehlendes Einkommen", () => {
    expect(scoreApplicant({ persons: 2, netIncome: 3000, moveIn: null, email: null, phone: null, documentsOk: false, status: "NEU" }, { warm: null, area: 60, free: null }).reasons).toContainEqual({ code: "rentOpen", ok: null });
  });
  it("ohne Angaben bleibt alles leer", () => {
    expect(parseInquiry("Ist die Wohnung noch frei?")).toEqual({ firstName: "", lastName: "", email: "", phone: "", persons: null, netIncome: null, moveIn: "" });
  });
});
