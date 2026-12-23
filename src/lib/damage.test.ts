import { describe, expect, it } from "vitest";
import { compareOffers, damageKind, damagePriority, matchContractors, type OfferInput } from "./damage";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const offer = (id: string, amount: number, x: Partial<OfferInput> = {}): OfferInput => ({ id, company: id, amount, items: null, startDate: null, warrantyYears: null, fixedPrice: true, ...x });

describe("Schadensart und Dringlichkeit", () => {
  it("erkennt die Art, Gefahr geht vor", () => {
    expect(damageKind("In der Küche riecht es nach Gas an der Therme")).toBe("GAS");
    expect(damageKind("Heizkörper im Bad bleibt kalt")).toBe("HEIZUNG");
    expect(damageKind("Schimmel an der feuchten Wand")).toBe("SCHIMMEL");
    expect(damageKind("Bitte um Rückruf")).toBe("SONST");
  });
  it("Heizungsausfall ist nur in der Heizperiode dringend", () => {
    expect(damagePriority("Die Heizung ist ausgefallen", d("2027-01-10"))).toBe("HOCH");
    expect(damagePriority("Die Heizung ist ausgefallen", d("2027-07-10"))).toBe("MITTEL");
    expect(damagePriority("Rohrbruch, Wasser läuft in den Keller", d("2027-07-10"))).toBe("HOCH");
    expect(damagePriority("Treppenlicht flackert, nicht eilig", d("2027-01-10"))).toBe("NIEDRIG");
  });
  it("schlägt passende Gewerke vor", () => {
    expect(matchContractors("WASSER", [{ trade: "Sanitär" }, { trade: "Elektro" }])).toEqual([{ trade: "Sanitär" }]);
  });
});

describe("Angebotsvergleich", () => {
  it("nimmt das günstigste, wenn sonst alles gleich ist", () => {
    const r = compareOffers([offer("B", 1200), offer("A", 1000)]);
    expect(r.map((x) => [x.offer.id, x.score])).toEqual([["A", 70], ["B", 58]]);
    expect(r[1].reasons[0]).toEqual({ code: "dearer", amount: 200, pct: 20 });
  });
  it("erkennt fehlende Leistungen und zieht ab drei Angeboten Punkte ab", () => {
    const r = compareOffers([
      offer("billig", 900, { items: "Heizkessel liefern" }),
      offer("voll", 1000, { items: "Heizkessel liefern\nEntsorgung Altgerät\nInbetriebnahme" }),
      offer("auch", 1050, { items: "Heizkessel, Entsorgung, Inbetriebnahme" }),
    ]);
    expect(r[0].offer.id).toBe("voll");
    const cheap = r.find((x) => x.offer.id === "billig")!;
    expect(cheap.incomplete).toBe(true);
    expect(cheap.reasons).toContainEqual({ code: "missing", items: "Entsorgung Altgerät, Inbetriebnahme" });
  });
  it("berücksichtigt Termin, Gewährleistung und Kostenvoranschlag", () => {
    const r = compareOffers([offer("A", 1000, { startDate: d("2027-05-01"), fixedPrice: false }), offer("B", 1050, { startDate: d("2027-02-01"), warrantyYears: 5 })]);
    expect(r[0].offer.id).toBe("B");
    expect(r[0].reasons.map((x) => x.code)).toEqual(["dearer", "earliest", "warranty"]);
    expect(r[1].reasons.map((x) => x.code)).toEqual(["cheapest", "estimate"]);
  });
  it("kommt mit leeren und einzelnen Angeboten zurecht", () => {
    expect(compareOffers([])).toEqual([]);
    expect(compareOffers([offer("A", 0)])).toEqual([]);
    expect(compareOffers([offer("A", 500)])[0].reasons).toEqual([]);
  });
});
