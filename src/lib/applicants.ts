// Mietinteressenten: Anfrage lesen und nach sachlichen Angaben vorsortieren. Bewertet werden nur Einkommen im
// Verhältnis zur Miete, Haushaltsgröße zur Fläche, Einzugstermin und Vollständigkeit. Herkunft, Name, Alter,
// Religion, Familienstand usw. fließen nicht ein (AGG); auch die KI darf sie nicht auswerten.
import { AMOUNT_RE, DATE_RE, pick, readAmount, readDate, readEmail, readPhone } from "@/lib/text-read";

export type ApplicantInput = {
  persons: number | null; netIncome: number | null; moveIn: Date | null; email: string | null; phone: string | null; documentsOk: boolean; status: string;
};
export type ApplicantReason =
  | { code: "income"; ok: boolean; pct: number }
  | { code: "size"; ok: boolean; persons: number; sqm: number }
  | { code: "moveInFits"; ok: true }
  | { code: "moveInOff"; ok: boolean; days: number; early: boolean }
  | { code: "documents"; ok: true }
  | { code: "incomeOpen" | "rentOpen" | "sizeOpen" | "moveInOpen" | "documentsOpen"; ok: null };

/** warm = Warmmiete im Monat, area = Wohnfläche, free = frei ab. Höchstens 100 Punkte. */
export function scoreApplicant(a: ApplicantInput, unit: { warm: number | null; area: number; free: Date | null }) {
  let score = 0;
  const reasons: ApplicantReason[] = [];
  if (a.netIncome && a.netIncome > 0 && unit.warm) {
    const q = unit.warm / a.netIncome;
    score += q <= 0.33 ? 40 : q <= 0.4 ? 25 : q <= 0.5 ? 10 : 0;
    reasons.push({ code: "income", ok: q <= 0.4, pct: Math.round(q * 100) });
  } else reasons.push({ code: a.netIncome ? "rentOpen" : "incomeOpen", ok: null });
  if (a.persons && unit.area) {
    const each = unit.area / a.persons;
    score += each >= 15 ? 25 : each >= 10 ? 12 : 0;
    reasons.push({ code: "size", ok: each >= 10, persons: a.persons, sqm: Math.round(each) });
  } else reasons.push({ code: "sizeOpen", ok: null });
  if (a.moveIn && unit.free) {
    const diff = Math.round((+a.moveIn - +unit.free) / 86_400_000);
    const days = Math.abs(diff);
    score += days <= 20 ? 20 : days <= 50 ? 10 : 0;
    reasons.push(days <= 20 ? { code: "moveInFits", ok: true } : { code: "moveInOff", ok: days <= 50, days, early: diff < 0 });
  } else reasons.push({ code: "moveInOpen", ok: null });
  if (a.email || a.phone) score += 8;
  if (a.documentsOk) {
    score += 7;
    reasons.push({ code: "documents", ok: true });
  } else reasons.push({ code: "documentsOpen", ok: null });
  return { score, reasons };
}

export type InquiryData = { firstName: string; lastName: string; email: string; phone: string; persons: number | null; netIncome: number | null; moveIn: string };
const NAME = String.raw`[A-ZÄÖÜ][\p{L}-]+(?:[ \t]+(?:von |van |de )?[A-ZÄÖÜ][\p{L}-]+){0,2}`;

/** Kontaktdaten aus einer Anfrage (E-Mail, Portal-Nachricht) ohne KI. */
export function parseInquiry(text: string): InquiryData {
  const name =
    pick(text, new RegExp(String.raw`(?:^|\n)[ \t]*(?:Name|Vor- und Nachname|Von)[ \t]*:[ \t]*(${NAME})`, "u")) ||
    pick(text, new RegExp(String.raw`(?:[Mm]ein Name ist|[Ii]ch hei(?:ß|ss)e)[ \t]+(${NAME})`, "u")) ||
    pick(text, new RegExp(String.raw`(?:[Gg]rüßen|[Gg]rüße|[Gg]ruß)[,!. \t]*\n+[ \t]*(${NAME})`, "u"));
  const parts = name.split(/\s+/).filter(Boolean);
  const moveIn = readDate(pick(text, new RegExp(String.raw`(?:\bab|\bzum|[Ee]inzug\w*)[^\d\n]{0,20}(${DATE_RE})`)));
  const persons =
    Number(pick(text, /[Pp]ersonen(?:zahl|anzahl)?[ \t]*[:=][ \t]*(\d{1,2})\b/)) ||
    Number(pick(text, /(?:^|[^\d/+.-])(\d)[ \t]*(?:-?[ \t]*köpfig|Personen)/)) ||
    ({ zweit: 2, dritt: 3, viert: 4, fünft: 5, sechst: 6 }[pick(text, /\bzu (zweit|dritt|viert|fünft|sechst)(?![a-zäöüß])/i).toLowerCase()] ?? 0) ||
    (/partner(?:in)? und ich|ich und mein\w* (?:partner|freund|frau|mann)/i.test(text) ? 2 : /\b(?:alleine?|single|einzelperson)\b/i.test(text) ? 1 : 0);
  return {
    firstName: parts.length > 1 ? parts.slice(0, -1).join(" ") : "",
    lastName: parts.at(-1) ?? "",
    email: readEmail(text),
    phone: readPhone(text),
    persons: persons || null,
    netIncome: readAmount(pick(text, new RegExp(String.raw`(?:[Nn]etto\w*|[Ee]inkommen|verdien\w*)[^\d\n]{0,30}(${AMOUNT_RE})`))),
    moveIn: moveIn ? moveIn.toISOString().slice(0, 10) : "",
  };
}

/** Ist die Mail eine Wohnungsanfrage? Für den Vorschlag im Posteingang. */
export const looksLikeInquiry = (subject: string, body: string) =>
  /besichtigung|interesse an (?:der|ihrer) wohnung|wohnungsanfrage|anfrage zu(?:r| ihrer)? (?:wohnung|anzeige|immobilie)|mietgesuch|exposé|expose|immobilienscout|immowelt|kleinanzeigen/i.test(`${subject}\n${body}`);
