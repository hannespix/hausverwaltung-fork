// Suchbegriffe zerlegen (reine Logik): jedes Wort muss irgendwo am Datensatz vorkommen, egal in welchem Feld.
// Telefonnummern und IBANs werden unabhängig von der Schreibweise verglichen.

const MAX_TERMS = 6;

/** Einzelne Suchwörter; Kommas trennen ebenfalls („Müller, Anna“). */
export function searchTerms(q: string): string[] {
  return [...new Set(q.split(/[\s,;]+/).filter(Boolean))].slice(0, MAX_TERMS);
}

/** Prisma-Bedingung: für jedes Wort muss eine der Feld-Bedingungen zutreffen. */
export function everyTerm<W>(terms: string[], fields: (like: { contains: string; mode: "insensitive" }) => W[]): { AND: { OR: W[] }[] } {
  return { AND: terms.map((t) => ({ OR: fields({ contains: escapeLike(t), mode: "insensitive" }) })) };
}

/** Prisma maskiert % und _ in contains nicht: sonst träfe „_“ jedes Zeichen. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/**
 * Ziffern einer Telefonnummer ohne Ländervorwahl und führende Null, damit „+49 170 123“, „0049170123“ und
 * „0170/123“ dasselbe finden. null, wenn die Eingabe keine Telefonnummer ist (Buchstaben oder unter 5 Ziffern).
 */
export function phoneCore(q: string): string | null {
  if (!/^[\d\s()/.+-]+$/.test(q)) return null;
  const digits = q.replace(/\D/g, "");
  const core = q.trim().startsWith("+") ? digits.replace(/^49/, "") : digits.replace(/^00(49)?/, "").replace(/^0/, "");
  return core.replace(/^0/, "").length >= 5 ? core.replace(/^0/, "") : null;
}

/** IBAN oder ein Teil davon ohne Leerzeichen; null, wenn die Eingabe keine sein kann. */
export function ibanPart(q: string): string | null {
  const s = q.replace(/\s/g, "").toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]*$/.test(s) || /^\d{4,}$/.test(s) ? s : null;
}

/** Regulärer Ausdruck, der alle Suchwörter trifft (Hervorhebung); längere zuerst. */
export function termsRegExp(terms: string[]): RegExp | null {
  if (terms.length === 0) return null;
  const esc = [...terms].sort((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(${esc.join("|")})`, "i");
}
