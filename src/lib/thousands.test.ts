import { describe, expect, it } from "vitest";
import { stripThousands } from "./thousands";

const col = (...values: string[]) => stripThousands([["Fläche", "Nr"], ...values.map((v) => [v, "1.001"])], [0, undefined, -1]).slice(1);

describe("Tausenderpunkte in CSV-Spalten", () => {
  it("deutsche Schreibweise, nur in den genannten Spalten", () => {
    expect(col("1.250", "850", "65,5", "1.250 €", "2.100.000")).toEqual([["1250", "1.001"], ["850", "1.001"], ["65,5", "1.001"], ["1250 €", "1.001"], ["2100000", "1.001"]]);
  });
  it("Datei mit Dezimalpunkten bleibt unverändert", () => {
    expect(col("53.125", "53.9").map((r) => r[0])).toEqual(["53.125", "53.9"]);
    expect(col("1.250", "0.125").map((r) => r[0])).toEqual(["1.250", "0.125"]);
  });
});
