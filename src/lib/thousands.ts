// „1.250“ in deutschem Text ist eintausendzweihundertfünfzig. In Datenbankwerten, JSON und type=number-Feldern
// ist der Punkt dagegen immer das Dezimalzeichen („12.345“ m³): dort diese Funktionen nicht verwenden.

const THOUSANDS = /^[-+]?[1-9]\d{0,2}(\.\d{3})+$/;
/** Nur Punkte in Dreiergruppen, ohne Komma und ohne führende Null („0.125“ bleibt eine Dezimalzahl)? */
export const isGermanThousands = (s: string) => THOUSANDS.test(s);

const bare = (s: string) => s.replace(/\s|€|EUR|CHF|m²|m2|qm/gi, "");

/**
 * Zahlenspalten einer CSV-Datei: Tausenderpunkte entfernen („1.250 €“ → „1250 €“). Steht in derselben Spalte auch eine
 * Zahl mit Dezimalpunkt („53.9“), schreibt die Datei Dezimalpunkte, dann bleibt die ganze Spalte, wie sie ist.
 * Zeile 0 ist der Kopf.
 */
export function stripThousands(rows: string[][], columns: (number | undefined)[]): string[][] {
  const cols = columns.filter((c): c is number => {
    if (c === undefined || c < 0) return false;
    const values = rows.slice(1).map((r) => bare(r[c] ?? ""));
    return values.some(isGermanThousands) && !values.some((v) => /^[-+]?\d*\.\d+$/.test(v) && !isGermanThousands(v));
  });
  if (!cols.length) return rows;
  return rows.map((r, i) => (i === 0 ? r : r.map((v, c) => (cols.includes(c) && isGermanThousands(bare(v)) ? v.replace(/\./g, "") : v))));
}
