import { describe, expect, it } from "vitest";
import { captureByRules, matchContact, readDue } from "./capture";

const now = new Date("2027-01-13T10:00:00Z"); // Mittwoch

describe("Telefonnotiz und Besprechung", () => {
  it("Heizungsausfall wird ein dringender Vorgang", () => {
    const r = captureByRules("Hallo. Frau Muster aus der Lindenstraße ruft an. Die Heizung im Wohnzimmer ist seit gestern ausgefallen. Bitte bis Freitag einen Handwerker schicken.", now);
    expect(r).toMatchObject({ category: "STOERUNG", priority: "HOCH", title: "Die Heizung im Wohnzimmer ist seit gestern ausgefallen" });
    expect(r.tasks).toEqual([{ title: "Bitte bis Freitag einen Handwerker schicken", due: "2027-01-15" }]);
  });
  it("Protokoll: Aufgaben mit Fristen", () => {
    const r = captureByRules("Besprechung Dachsanierung\n- Angebote liegen bei 12.000 €\n- Herr Beispiel holt bis 31.01.2027 ein drittes Angebot ein, bitte nachfragen\n- Verwaltung soll in 2 Wochen die Eigentümer informieren", now);
    expect(r.tasks.map((t) => t.due)).toEqual(["2027-01-31", "2027-01-27"]);
  });
  it("Fristen in Worten", () => {
    const f = (s: string) => readDue(s, now);
    expect([f("heute noch"), f("bis morgen"), f("Guten Morgen"), f("am Mittwoch"), f("nächste Woche"), f("am 5.1."), f("irgendwann")]).toEqual(["2027-01-13", "2027-01-14", "", "2027-01-20", "2027-01-22", "2028-01-05", ""]);
  });
  it("zwei Fristen in einem Satz werden zwei Aufgaben", () => {
    expect(captureByRules("Bitte bis Freitag einen Handwerker schicken und am 04.01.2027 zurückrufen. Bitte Fenster und Türen prüfen.", new Date("2026-12-23T10:00:00Z")).tasks).toEqual([
      { title: "Bitte bis Freitag einen Handwerker schicken", due: "2026-12-25" }, { title: "Am 04.01.2027 zurückrufen", due: "2027-01-04" }, { title: "Bitte Fenster und Türen prüfen", due: "" },
    ]);
  });
  it("leerer Text stürzt nicht ab", () => {
    expect(captureByRules("", now)).toMatchObject({ title: "", tasks: [] });
  });
  it("erkennt den Anrufer über Nummer, Namen oder eindeutigen Nachnamen", () => {
    const c = (id: string, name: string, phone: string | null = null) => ({ id, name, phone, unitId: null, propertyId: null, unitLabel: null });
    const list = [c("1", "Eva Muster", "+49 171 2345678"), c("2", "Tom Beispiel"), c("3", "Ina Beispiel")];
    expect(matchContact("Rückruf unter 0171/2345678", list)?.id).toBe("1");
    expect(matchContact("Tom Beispiel meldet einen Schaden", list)?.id).toBe("2");
    expect(matchContact("Frau Muster ruft an", list)?.id).toBe("1");
    expect(matchContact("Herr Beispiel ruft an", list)).toBeNull(); // zwei gleichen Namens
    expect(matchContact("Das Muster der Tapete", list)).toBeNull();
  });
});
