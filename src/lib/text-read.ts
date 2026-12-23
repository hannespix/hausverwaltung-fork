// Angaben aus deutschem Fließtext lesen: Datum, Betrag, E-Mail, Telefon. Reine Funktionen, Grundlage der
// regelbasierten Erkennung (Verträge, Rechnungen, Anfragen, Telefonnotizen) ohne KI.

export const iso = (d: Date) => d.toISOString().slice(0, 10);
const DAY = 86_400_000;
export const addDays = (d: Date, n: number) => new Date(+d + n * DAY);
/** Monate addieren; der 31. rutscht auf den letzten Tag des Zielmonats, nicht in den nächsten. */
export function addMonths(d: Date, n: number): Date {
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)));
}
export const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

const MONTHS = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
export const DATE_RE = String.raw`(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\s?\d{1,2}\.\s?(?:\d{4}|\d{2})(?!\d)|\d{1,2}\.\s?(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\s+\d{4})`;

/** „1.4.2027“, „01.04.27“, „1. April 2027“ oder ISO; ungültige Tage ergeben null. */
export function readDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const t = s.trim().toLowerCase();
  let y = 0, m = 0, d = 0;
  let x = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (x) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = t.match(/^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})/))) [d, m, y] = [+x[1], +x[2], x[3].length === 2 ? 2000 + +x[3] : +x[3]];
  else if ((x = t.match(/^(\d{1,2})\.\s?([a-zä]+)\s+(\d{4})/))) [d, m, y] = [+x[1], MONTHS.indexOf(x[2]) + 1, +x[3]];
  if (!m || y < 1900 || y > 2200) return null;
  const r = new Date(Date.UTC(y, m - 1, d));
  return r.getUTCMonth() === m - 1 && r.getUTCDate() === d ? r : null;
}

export const AMOUNT_RE = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?(?!\d)`;

/** Betrag in deutscher Schreibweise: „1.234,56“, „1.500“ (= 1500), „850,-“, „12.50“. */
export function readAmount(s: string | null | undefined): number | null {
  if (!s) return null;
  const t = s.replace(/[^\d.,]/g, "").replace(/[.,]$/, "");
  if (!/\d/.test(t)) return null;
  const n = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t;
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
}

/** Erste Gruppe eines Treffers, getrimmt; sonst "". */
export const pick = (text: string, re: RegExp) => (text.match(re)?.[1] ?? "").trim();

export const readEmail = (t: string) => pick(t, /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/);
export const readPhone = (t: string) => pick(t, /((?:\+\d{2}|\b0)[\d /()-]{6,20}\d)/).replace(/\s+/g, " ");
/** Kleinschreibung ohne Umlaute, für Vergleiche. */
export const norm = (s: string | null | undefined) =>
  (s ?? "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/\s+/g, " ").trim();

/** Satz bzw. Zeile um eine Fundstelle, als Beleg für den Leser. */
export function quoteAt(text: string, index: number, max = 240): string {
  const from = Math.max(text.lastIndexOf("\n", index) + 1, text.slice(0, index).search(/[.!?]\s+(?=[A-ZÄÖÜ§(])[^.!?]*$/) + 1, index - max / 2);
  const rest = text.slice(from);
  const end = rest.slice(index - from).search(/(?:[a-zäöüß)€]\.\s)|\n\s*\n/);
  return rest.slice(0, Math.min(max, end < 0 ? max : index - from + end + 2)).replace(/\s+/g, " ").trim();
}
