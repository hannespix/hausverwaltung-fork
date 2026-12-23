/** JSON aus einer KI-Antwort holen: reines JSON, im Code-Block oder mit Text drumherum. null = keins gefunden. */
export function extractJson(text: string): unknown {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const close = text[start] === "{" ? "}" : "]";
  for (let end = text.lastIndexOf(close); end > start; end = text.lastIndexOf(close, end - 1)) {
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      // kürzer versuchen: nach dem JSON kann noch Text mit Klammern stehen
    }
  }
  return null;
}
