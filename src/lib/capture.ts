// Telefonnotiz oder Besprechung in Vorgang, Notiz und Aufgaben überführen (regelbasiert, ohne KI).
import { damageKind, damagePriority } from "@/lib/damage";
import { addDays, DATE_RE, dayOf, iso, norm, pick, readDate, readPhone } from "@/lib/text-read";

export type CaptureTask = { title: string; due: string };
export type CaptureResult = {
  title: string; summary: string; category: "STOERUNG" | "SCHADEN" | "WARTUNG" | "RECHNUNG" | "VERTRAG" | "SONSTIGES"; priority: "HOCH" | "MITTEL" | "NIEDRIG"; tasks: CaptureTask[];
};
export type CaptureContact = { id: string; name: string; phone: string | null; unitId: string | null; propertyId: string | null; unitLabel: string | null };

const sentences = (t: string) => t.replace(/([a-zäöüß)\d]{2}[.!?])\s+(?=[A-ZÄÖÜ])/g, "$1\n").split(/\n+/).map((s) => s.replace(/^[\s\-–•*]+/, "").trim()).filter(Boolean);
const cap = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);

const WEEKDAYS = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];
/** Frist aus einem Satz: Datum, „morgen“, „bis Freitag“, „nächste Woche“, „in 2 Wochen“. */
export function readDue(s: string, now: Date): string {
  const d = readDate(pick(s, new RegExp(`(${DATE_RE})`, "i")));
  if (d) return iso(d);
  const today = dayOf(now);
  const short = s.match(/\b(\d{1,2})\.\s?(\d{1,2})\.(?!\d)/); // „15.3.“ ohne Jahr: nächster solcher Tag
  if (short) {
    for (const y of [today.getUTCFullYear(), today.getUTCFullYear() + 1]) {
      const x = readDate(`${short[1]}.${short[2]}.${y}`);
      if (x && x >= today) return iso(x);
    }
  }
  const t = norm(s);
  if (/\bheute\b/.test(t)) return iso(today);
  if (/\buebermorgen\b/.test(t)) return iso(addDays(today, 2));
  if (/\bmorgen\b/.test(t) && !/guten morgen|am morgen/.test(t)) return iso(addDays(today, 1));
  const n = t.match(/in (\d{1,2}|ein|einer|zwei|drei|vier) (tag|woche)/);
  if (n) return iso(addDays(today, (Number(n[1]) || { ein: 1, einer: 1, zwei: 2, drei: 3, vier: 4 }[n[1]] || 1) * (n[2] === "woche" ? 7 : 1)));
  const wd = WEEKDAYS.findIndex((w) => new RegExp(`\\b${w}\\b`).test(t));
  if (wd >= 0) return iso(addDays(today, ((wd - today.getUTCDay() + 7) % 7 || 7)));
  if (/naechste[rn]? woche/.test(t)) return iso(addDays(today, ((8 - today.getUTCDay()) % 7 || 7) + 4)); // Freitag der nächsten Woche
  return "";
}

const TODO = /\b(muss|muessen|soll|sollen|sollte|bitte|kuemmert sich|uebernimmt|beauftrag\w*|zurueckrufen|rueckruf|anrufen|nachfragen|schickt|schicken|senden|klaeren|klaert|pruefen|prueft|einholen|holt|besorgen|erledigen|to-?do|aufgabe|organisier\w*|veranlassen|terminieren|vereinbaren)\b/;
const NOISE = /^(hallo|guten (tag|morgen|abend)|danke|vielen dank|tschuess|auf wiederhoeren|mit freundlichen|viele gruesse)\b/;

/** „bis Freitag Handwerker schicken und am 4.1. zurückrufen“ sind zwei Aufgaben. */
function splitTasks(s: string, now: Date): string[] {
  const parts = s.split(/\s+und\s+/);
  for (let i = 1; i < parts.length; i++) {
    const a = parts.slice(0, i).join(" und "), b = parts.slice(i).join(" und ");
    if ([a, b].every((x) => TODO.test(norm(x)) && readDue(x, now))) return [a, b.charAt(0).toUpperCase() + b.slice(1)];
  }
  return [s];
}

export function captureByRules(text: string, now: Date): CaptureResult {
  const all = sentences(text).filter((s) => !NOISE.test(norm(s)) || s.length > 60);
  const kind = damageKind(text);
  const t = norm(text);
  const category: CaptureResult["category"] =
    kind === "LAERM" ? "SONSTIGES"
    : /rechnung|abrechnung|nachzahlung|guthaben|mahnung/.test(t) && kind === "SONST" ? "RECHNUNG"
    : /kuendig|mietvertrag|untermiet|einzug|auszug/.test(t) && kind === "SONST" ? "VERTRAG"
    : /wartung|inspektion/.test(t) ? "WARTUNG"
    : /schaden|bruch|schimmel|undicht|feucht|kaputt/.test(t) ? "SCHADEN"
    : kind !== "SONST" ? "STOERUNG" : "SONSTIGES";
  const key = all.find((s) => damageKind(s) === kind && kind !== "SONST") ?? all[0] ?? "";
  const tasks = all.filter((s) => TODO.test(norm(s))).flatMap((s) => splitTasks(s, now)).slice(0, 12).map((s) => ({ title: cap(s.replace(/^(to-?do|aufgabe)\s*:?\s*/i, "").replace(/[.]$/, ""), 160), due: readDue(s, now) }));
  return {
    title: cap(key.replace(/[.!]$/, ""), 80),
    summary: all.length <= 5 ? all.join("\n") : [...new Set([all[0], key, ...all.filter((s) => TODO.test(norm(s)) || new RegExp(DATE_RE).test(s) || /€|euro|beschl|einig|ergebnis|entschied/i.test(s))])].slice(0, 8).join("\n"),
    category, priority: damagePriority(text, now), tasks,
  };
}

/** Anrufer erkennen: zuerst über die Telefonnummer, dann über den vollen Namen, dann über einen eindeutigen Nachnamen. */
export function matchContact(text: string, contacts: CaptureContact[]): CaptureContact | null {
  const digits = (s: string | null) => (s ?? "").replace(/^\s*(\+49|0049)/, "0").replace(/\D/g, "");
  const phone = digits(readPhone(text));
  if (phone.length >= 7) {
    const hit = contacts.filter((c) => digits(c.phone) === phone);
    if (hit.length) return hit[0];
  }
  const words = ` ${norm(text).replace(/[^a-z0-9]+/g, " ")} `;
  const clean = (s: string) => norm(s).replace(/[^a-z0-9]+/g, " ").trim();
  const full = contacts.filter((c) => clean(c.name).includes(" ") && words.includes(` ${clean(c.name)} `));
  if (full.length === 1) return full[0];
  if (full.length > 1) return full.find((c) => c.unitId) ?? full[0];
  // nur Nachname: bloß nach „Herr/Frau/Familie“ oder „hier (ist)“ und nur, wenn es genau einer ist
  const last = contacts.filter((c) => {
    const l = clean(c.name).split(" ").pop() ?? "";
    return l.length > 2 && new RegExp(` (herrn?|frau|fam|familie|mieter|mieterin|hier|ist) ${l} `).test(words);
  });
  return new Set(last.map((c) => c.id)).size === 1 ? last[0] : null;
}
