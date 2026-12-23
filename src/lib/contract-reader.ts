// Verträge auslesen: Eckdaten und Klauseln mit Fundstelle, Hinweise auf übliche Fallstricke, Abgleich mit dem Bestand.
// Regelbasiert für deutsche Mustertexte; mit KI liefert sie dieselbe Struktur. Hinweise ersetzen keine Rechtsberatung.
import { z } from "zod";
import { addDays, addMonths, AMOUNT_RE, DATE_RE, iso, pick, quoteAt, readAmount, readDate } from "@/lib/text-read";

export const CONTRACT_KINDS = ["MIETE", "DIENSTLEISTUNG", "VERSICHERUNG", "SONSTIGES"] as const;
export const CLAUSES = ["INDEX", "STAFFEL", "KUENDIGUNG", "VERLAENGERUNG", "KAUTION", "KLEINREPARATUR", "SCHOENHEIT", "TIERE", "UNTERMIETE", "BETRIEBSKOSTEN", "KUENDIGUNGSVERZICHT", "HAFTUNG", "PREISANPASSUNG"] as const;
export type ClauseKind = (typeof CLAUSES)[number];
export const HINTS = ["depositHigh", "noticeLong", "rigidRenovation", "petBan", "smallRepairsNoLimit", "smallRepairsHigh", "indexAndSteps", "waiverLong", "autoRenew"] as const;
export type ContractHint = (typeof HINTS)[number];

// Leere Angaben kommen von KI-Modellen mal als null, "" oder fehlend
const text = z.union([z.string(), z.number()]).nullish().transform((v) => (v == null ? "" : String(v).trim().slice(0, 300)));
const amount = z.union([z.number(), z.string()]).nullish().transform((v) => (typeof v === "number" ? (Number.isFinite(v) ? Math.round(v * 100) / 100 : null) : readAmount(v)));
const day = z.string().nullish().transform((v) => { const d = readDate(v); return d ? iso(d) : ""; });
const months = z.union([z.number(), z.string()]).nullish().transform((v) => { const n = Math.round(Number(v)); return v != null && v !== "" && n > 0 && n <= 600 ? n : null; });
const yes = z.boolean().nullish().transform((v) => !!v);
export const contractSchema = z.object({
  kind: z.enum(CONTRACT_KINDS).catch("SONSTIGES"),
  partner: text, // Mieter bzw. Vertragspartner
  subject: text, // Wohnung, Leistung
  start: day, end: day,
  rentCold: amount, prepayment: amount, deposit: amount, yearlyAmount: amount,
  noticeMonths: months, renewalMonths: months, waiverMonths: months,
  area: amount, persons: months,
  indexed: yes, stepped: yes,
  clauses: z.array(z.object({ kind: z.enum(CLAUSES), quote: z.string().transform((s) => s.trim().slice(0, 500)) }).nullable().catch(null)).nullish().transform((l) => (l ?? []).filter((c) => c != null).slice(0, 20)),
});
export type ContractData = z.infer<typeof contractSchema>;

const CLAUSE_RE: Record<ClauseKind, RegExp> = {
  INDEX: /indexmiete|verbraucherpreisindex|preisindex für die lebenshaltung/i,
  STAFFEL: /staffelmiete|miete erhöht sich (?:wie folgt|ab dem|jeweils)/i,
  KUENDIGUNGSVERZICHT: /(?:verzicht\w*[^.]{0,80}kündig|kündigungsverzicht|kündigungsausschluss|kündigung[^.]{0,60}ausgeschlossen)/i,
  KUENDIGUNG: /kündigungsfrist|gekündigt werden|kündbar|kündigung (?:muss|ist|bedarf|hat)/i,
  VERLAENGERUNG: /verlängert sich|stillschweigend(?:e)? verlänger/i,
  KAUTION: /kaution|mietsicherheit/i,
  KLEINREPARATUR: /kleinreparatur|kleine\w* instandhaltung|bagatellschäden/i,
  SCHOENHEIT: /schönheitsreparatur/i,
  TIERE: /tierhaltung|haustier|haltung von (?:tieren|hunden)/i,
  UNTERMIETE: /untervermiet|untermiete|überlassung an dritte/i,
  BETRIEBSKOSTEN: /betriebskosten|nebenkosten/i,
  HAFTUNG: /haftung|haftet/i,
  PREISANPASSUNG: /preisanpassung|anpassung (?:der vergütung|des entgelts|der prämie)|vergütung[^.]{0,60}(?:erhöh|angepasst)/i,
};
const NUM: Record<string, number> = { ein: 1, eine: 1, einem: 1, einen: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, neun: 9, zwölf: 12 };
/** „drei Monate“, „3 Monaten“, „zwei Jahre“ → Monate */
function span(s: string): number | null {
  const m = s.toLowerCase().match(/(\d{1,3}|[a-zäöü]+)\s*(?:\(\w+\)\s*)?(monat|jahr|woche)/);
  if (!m) return null;
  const n = Number(m[1]) || NUM[m[1]] || 0;
  return n ? (m[2] === "jahr" ? n * 12 : m[2] === "woche" ? Math.max(1, Math.round(n / 4.35)) : n) : null;
}
const SPAN = String.raw`(?:\d{1,3}|ein\w*|zwei|drei|vier|fünf|sechs|neun|zwölf)\s*(?:\(\w+\)\s*)?(?:Monat|Jahr|Woche)\w*`;
const EUR = String.raw`(?:EUR|Euro|€)?[ \t]*(${AMOUNT_RE})[ \t]*(?:,-+)?[ \t]*(?:EUR|Euro|€)?`;

/** Angaben und Klauseln aus dem Vertragstext lesen. */
export function readContractByRules(raw: string): ContractData {
  // Trennstriche am Zeilenende zusammenziehen, Absätze behalten
  const t = raw.replace(/\r/g, "").replace(/(\p{Ll})-\n(\p{Ll})/gu, "$1$2").replace(/[ \t]+/g, " ");
  const money = (label: string) => readAmount(pick(t, new RegExp(String.raw`(?:${label})[^\d§]{0,60}?${EUR}`, "i")));
  const kind = /mietvertrag|mietverhältnis|\bmieter/i.test(t) ? "MIETE" : /versicherungsschein|versicherungsnehmer|versicherungsvertrag/i.test(t) ? "VERSICHERUNG" : /auftragnehmer|wartungsvertrag|dienstleistung|hausmeister|liefervertrag/i.test(t) ? "DIENSTLEISTUNG" : "SONSTIGES";
  const start = readDate(pick(t, new RegExp(String.raw`(?:beginnt|mietbeginn|vertragsbeginn|versicherungsbeginn|laufzeit ab|tritt)[^\d]{0,40}(${DATE_RE})`, "i")));
  const end = readDate(pick(t, new RegExp(String.raw`(?:endet|befristet bis|mietende|vertragsende|ablauf|laufzeit bis|läuft bis|(?:laufzeit|beginnt)[^.\n]{0,60}\bbis(?: zum)?)[^\d.]{0,30}(${DATE_RE})`, "i")));
  const clauses = CLAUSES.flatMap((k) => {
    const m = CLAUSE_RE[k].exec(t);
    return m ? [{ kind: k, quote: quoteAt(t, m.index) }] : [];
  });
  const has = (k: ClauseKind) => clauses.some((c) => c.kind === k);
  const near = (re: RegExp) => { const m = t.match(re); return m ? span(m[0].slice(m[0].search(new RegExp(SPAN, "i")))) : null; };
  const partner =
    pick(t, /(?:^|\n)[ \t]*(?:Mieter(?:in)?|Auftragnehmer(?:in)?|Versicherer|Dienstleister|Lieferant)[ \t]*(?:\(\w+\))?[ \t]*:[ \t]*([^\n,;]{3,80})/i) ||
    pick(t, /\bund\s+(?:dem\s+|der\s+)?(?:Mieter(?:in)?|Auftragnehmer(?:in)?)\s+((?:Herrn?\s+|Frau\s+|Firma\s+)?[A-ZÄÖÜ][^\n,;]{3,60})/) ||
    pick(t, /\bund\s+((?:Herrn?|Frau|Familie|Firma)[^\n,;]{3,60})/) ||
    // Name über „– nachfolgend Mieter genannt –“ bzw. „als Mieter“
pick(t, /(?:^|\n)[ \t]*([A-ZÄÖÜ][^\n,;:(–]{3,60}?)[ \t]*[,(–-]*[ \t]*(?:nachfolgend|nachstehend|im Folgenden|als)[ \t]+[„"']?(?:der[ \t]+|die[ \t]+)?(?:Mieter|Auftragnehmer)/);
  // eine negierte Erwähnung („eine Indexmiete wird nicht vereinbart“) ist keine Vereinbarung
  const agreed = (k: ClauseKind) => { const q = clauses.find((c) => c.kind === k)?.quote; return !!q && !/\b(?:nicht|keine)\b/i.test(q); };
  return contractSchema.parse({
    kind,
    partner: partner.replace(/^(?:Herrn?|Frau|Firma)\s+/, ""),
    subject: pick(t, /(?:Wohnung|Mietsache|Mieträume|Mietobjekt|Vertragsgegenstand|Gegenstand)[ \t]*:[ \t]*([^\n]{3,120})/i),
    start: start && iso(start), end: end && iso(end),
    rentCold: kind === "MIETE" ? money(String.raw`grundmiete|kaltmiete|nettomiete|nettokaltmiete|monatliche miete|miete beträgt`) : null,
    prepayment: kind === "MIETE" ? money(String.raw`(?:betriebskosten|nebenkosten)?-?\s?vorauszahlung\w*|betriebskosten[^.\n]{0,40}(?:monatlich|vorauszahlung\w*)`) : null,
    deposit: money(String.raw`kaution|mietsicherheit`),
    yearlyAmount: kind === "MIETE" ? null : money(String.raw`jahresprämie|jahresbeitrag|jährlich\w*|pro jahr|vergütung|pauschale`),
    noticeMonths: near(new RegExp(String.raw`(?:kündigungsfrist|kündig\w*|gekündigt)[^.§]{0,120}?${SPAN}`, "i")) ?? near(new RegExp(String.raw`frist von ${SPAN}`, "i")),
    renewalMonths: near(new RegExp(String.raw`verlängert sich[^.§]{0,80}?${SPAN}`, "i")),
    waiverMonths: has("KUENDIGUNGSVERZICHT") ? near(new RegExp(String.raw`(?:verzicht|ausgeschlossen|ausschluss)[^.§]{0,120}?${SPAN}`, "i")) ?? near(new RegExp(String.raw`${SPAN}[^.§]{0,80}(?:ausgeschlossen|verzicht)`, "i")) : null,
    area: readAmount(pick(t, /(?:wohnfläche|nutzfläche|fläche)[^\d]{0,30}(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:m²|m2|qm|quadratmeter)/i)),
    persons: Number(pick(t, /(\d{1,2})\s*Personen/)) || null,
    indexed: agreed("INDEX"), stepped: agreed("STAFFEL"),
    clauses,
  });
}

/** Hinweise auf Fallstricke; nur für Wohnraummiete die mietrechtlichen. */
export function contractHints(c: ContractData): ContractHint[] {
  const out: ContractHint[] = [];
  const q = (k: ClauseKind) => c.clauses.find((x) => x.kind === k)?.quote ?? "";
  if (c.kind === "MIETE") {
    if (c.deposit && c.rentCold && c.deposit > c.rentCold * 3 + 0.01) out.push("depositHigh"); // § 551 BGB
    if (c.noticeMonths && c.noticeMonths > 3) out.push("noticeLong"); // § 573c Abs. 4 BGB
    if (/(?:alle|spätestens|mindestens)[^.]{0,40}(?:\d|drei|fünf|sieben|zehn)[^.]{0,12}jahre/i.test(q("SCHOENHEIT")) && !/in der regel|im allgemeinen|üblicherweise/i.test(q("SCHOENHEIT"))) out.push("rigidRenovation");
    if (/tier[^.]{0,60}(?:verboten|untersagt|nicht gestattet|ausgeschlossen|unzulässig)/i.test(q("TIERE")) && !/kleintier/i.test(q("TIERE"))) out.push("petBan");
    if (q("KLEINREPARATUR")) {
      const max = readAmount(pick(q("KLEINREPARATUR"), new RegExp(String.raw`(${AMOUNT_RE})\s*(?:EUR|Euro|€)`, "i")));
      if (max == null) out.push("smallRepairsNoLimit");
      else if (max > 120) out.push("smallRepairsHigh");
    }
    if (c.indexed && c.stepped) out.push("indexAndSteps"); // §§ 557a, 557b BGB schließen sich aus
    if (c.waiverMonths && c.waiverMonths > 48) out.push("waiverLong"); // BGH: höchstens vier Jahre
  } else if (c.renewalMonths && c.end) out.push("autoRenew");
  return out;
}

/**
 * Laufzeitende und letzter Tag, an dem die Kündigung zugehen muss. Bei stiller Verlängerung das nächste noch erreichbare Ende.
 * Für Mietverträge nur, wenn ein Ende vereinbart ist.
 */
export function noticeDates(c: Pick<ContractData, "end" | "noticeMonths" | "renewalMonths">, now: Date): { end: Date | null; noticeBy: Date | null } {
  let end = readDate(c.end);
  if (!end) return { end: null, noticeBy: null };
  const by = (e: Date) => (c.noticeMonths ? addDays(addMonths(addDays(e, 1), -c.noticeMonths), -1) : e);
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let i = 0; c.renewalMonths && by(end) < today && i < 600; i++) end = addDays(addMonths(addDays(end, 1), c.renewalMonths), -1);
  return { end, noticeBy: by(end) };
}

export type LeaseFacts = { rentCold: number; prepayment: number; deposit: number | null; start: string; end: string; noticeMonths: number | null; area: number; indexed: boolean };
/** Abweichungen zwischen Vertrag und Bestand; nur Angaben, die im Vertrag gefunden wurden. */
export function compareWithLease(c: ContractData, l: LeaseFacts) {
  const out: { field: "rentCold" | "prepayment" | "deposit" | "start" | "end" | "noticeMonths" | "area" | "indexed"; contract: string | number | boolean; stored: string | number | boolean | null }[] = [];
  const num = (field: "rentCold" | "prepayment" | "deposit" | "area" | "noticeMonths", tol = 0.01) => {
    const v = c[field];
    if (v != null && (l[field] == null || Math.abs(v - l[field]!) > tol)) out.push({ field, contract: v, stored: l[field] });
  };
  num("rentCold"); num("prepayment"); num("deposit"); num("area"); num("noticeMonths");
  if (c.start && c.start !== l.start) out.push({ field: "start", contract: c.start, stored: l.start });
  if (c.end && c.end !== l.end) out.push({ field: "end", contract: c.end, stored: l.end || null });
  if (c.indexed && !l.indexed) out.push({ field: "indexed", contract: true, stored: false });
  return out;
}
