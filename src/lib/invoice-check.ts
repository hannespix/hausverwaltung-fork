// Eingangsrechnung lesen und prüfen: doppelt, neue Bankverbindung, Angebot, Vorjahr, frühere Rechnungen derselben Firma.
import { AMOUNT_RE, DATE_RE, iso, norm, pick, readAmount, readDate } from "@/lib/text-read";

export type InvoiceFacts = { id: string; contractorId: string | null; company: string; number: string; date: string; total: number | null; iban: string; type: string | null; year: number | null };

const TYPES: [string, RegExp][] = [
  ["AUFZUG", /aufzug|fahrstuhl/], ["SCHORNSTEIN", /schornstein|kaminkehrer|feuerstaettenschau/], ["MUELL", /abfall|muell|entsorgung/],
  ["VERSICHERUNG", /versicherung/], ["GRUNDSTEUER", /grundsteuer/], ["GARTENPFLEGE", /garten|gruenpflege|baumpflege/], ["STRASSENREINIGUNG", /winterdienst|strassenreinigung/],
  ["GEBAEUDEREINIGUNG", /treppenhausreinigung|gebaeudereinigung|unterhaltsreinigung/], ["HAUSWART", /hausmeister|hauswart/], ["BELEUCHTUNG", /allgemeinstrom|stromlieferung|strom(abrechnung|rechnung)/],
  ["ENTWAESSERUNG", /abwasser|schmutzwasser|niederschlagswasser/], ["HEIZUNG", /erdgas|gaslieferung|heizoel|fernwaerme|heizkosten/], ["WASSER", /trinkwasser|wasserversorgung|wasserrechnung/],
  ["INSTANDHALTUNG", /reparatur|instandsetzung|montage|austausch|stoerung/],
];
export const guessCostType = (text: string) => TYPES.find(([, re]) => re.test(norm(text)))?.[0] ?? null;

const legal = /\b(gmbh|mbh|ug|ag|kg|ohg|gbr|e k|ek|co|und|the|firma)\b/g;
const companyKey = (s: string) => norm(s).replace(/[^a-z0-9]+/g, " ").replace(legal, " ").replace(/\s+/g, " ").trim();
export type ContractorLike = { id: string; name: string; bankName: string | null; email: string | null };

/** Handwerker im Text: Name oder Bankname als ganze Wörter, sonst die (firmeneigene) Mail-Domain. */
export function findContractor<T extends ContractorLike>(text: string, list: T[]): T | null {
  const t = ` ${companyKey(text)} `;
  const names = list.flatMap((c) => [c.name, ...(c.bankName ?? "").split(",")].map((n) => ({ c, k: companyKey(n) }))).filter((x) => x.k.length > 3).sort((a, b) => b.k.length - a.k.length);
  const hit = names.find((x) => t.includes(` ${x.k} `));
  if (hit) return hit.c;
  const free = /@(gmail|gmx|web|t-online|outlook|hotmail|yahoo|icloud|freenet|aol|posteo|mailbox)\./;
  return list.find((c) => c.email && !free.test(c.email) && norm(text).includes(`@${norm(c.email).split("@")[1]}`)) ?? null;
}

export function readInvoice(id: string, text: string, contractors: ContractorLike[], known: { number?: string | null; total?: number | null } = {}): InvoiceFacts {
  const c = findContractor(text, contractors);
  // Endbetrag: letzter Betrag hinter einem Summenwort („zu zahlen“ schlägt „Gesamtbetrag“ schlägt „Summe“)
  const sum = (label: string) => { const m = [...text.matchAll(new RegExp(String.raw`(?:${label})[^\d\n]{0,50}(${AMOUNT_RE})`, "gi"))]; return m.length ? readAmount(m.at(-1)![1]) : null; };
  const total = known.total ?? sum(String.raw`zu zahlen(?:der betrag)?|zahlbetrag|rechnungsbetrag|endbetrag`) ?? sum(String.raw`gesamtbetrag|gesamtsumme|bruttobetrag|brutto`) ?? sum(String.raw`\bsumme|gesamt\b`);
  const date = readDate(pick(text, new RegExp(String.raw`(?:rechnungsdatum|datum|vom)[^\d\n]{0,20}(${DATE_RE})`, "i")) || pick(text, new RegExp(`(${DATE_RE})`, "i")));
  return {
    id, contractorId: c?.id ?? null, company: c?.name ?? "", number: known.number ?? pick(text, /(?:rechnungs?\s?-?\s?(?:nr|nummer)\.?|rechnung nr\.?|rg\.?-?nr\.?)[ \t:]*([A-Z0-9][\w/.-]{1,30})/i),
    date: date ? iso(date) : "", total, iban: pick(text, /\b(DE\d{2}(?:[ ]?\d{4}){4}[ ]?\d{2})\b/).replace(/\s/g, ""), type: guessCostType(text), year: date?.getUTCFullYear() ?? null,
  };
}

export type InvoiceFinding =
  | { level: 2; code: "duplicate"; number: string; otherId: string }
  | { level: 2; code: "newIban" }
  | { level: 0 | 1 | 2; code: "offer"; ticket: string; offer: number; diff: number }
  | { level: 0 | 1 | 2; code: "previousYear"; type: string; before: number; now: number; pct: number }
  | { level: 0 | 1; code: "lastInvoice"; before: number; date: string; pct: number }
  | { level: 1; code: "unreadable" };

export function checkInvoice(inv: InvoiceFacts, ctx: {
  others: InvoiceFacts[]; offers: { ticket: string; contractorId: string | null; amount: number }[]; costsBefore: Record<string, number>; costsNow: Record<string, number>;
}): InvoiceFinding[] {
  if (!inv.total) return [{ level: 1, code: "unreadable" }];
  const out: InvoiceFinding[] = [];
  const same = inv.contractorId ? ctx.others.filter((o) => o.id !== inv.id && o.contractorId === inv.contractorId) : [];
  const dup = ctx.others.find((o) => o.id !== inv.id && inv.number && norm(o.number) === norm(inv.number) && o.total === inv.total) ?? same.find((o) => inv.number && norm(o.number) === norm(inv.number));
  if (dup) out.push({ level: 2, code: "duplicate", number: inv.number, otherId: dup.id });
  const ibans = same.filter((o) => o.iban && o.date <= inv.date).map((o) => o.iban);
  if (inv.iban && ibans.length && !ibans.includes(inv.iban)) out.push({ level: 2, code: "newIban" });
  // Angebot derselben Firma, das dem Betrag am nächsten liegt
  const offer = inv.contractorId ? ctx.offers.filter((o) => o.contractorId === inv.contractorId).sort((a, b) => Math.abs(a.amount - inv.total!) - Math.abs(b.amount - inv.total!))[0] : undefined;
  if (offer && inv.total < offer.amount * 2 && inv.total > offer.amount / 2) {
    const diff = Math.round((inv.total - offer.amount) * 100) / 100;
    out.push({ level: diff > offer.amount * 0.15 ? 2 : diff > 1 ? 1 : 0, code: "offer", ticket: offer.ticket, offer: offer.amount, diff });
  }
  if (inv.type && inv.type !== "INSTANDHALTUNG" && ctx.costsBefore[inv.type]) {
    const before = ctx.costsBefore[inv.type];
    const now = Math.max(ctx.costsNow[inv.type] ?? 0, inv.total);
    out.push({ level: now > before * 1.35 ? 2 : now > before * 1.12 ? 1 : 0, code: "previousYear", type: inv.type, before, now, pct: Math.round((now / before - 1) * 100) });
  }
  const last = same.filter((o) => o.total && o !== dup && o.date && o.date < inv.date).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (last) out.push({ level: inv.total > last.total! * 1.3 ? 1 : 0, code: "lastInvoice", before: last.total!, date: last.date, pct: Math.round((inv.total / last.total! - 1) * 100) });
  return out.sort((a, b) => b.level - a.level);
}
