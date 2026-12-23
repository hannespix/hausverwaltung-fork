import { isWorkday } from "@/lib/holidays";
import type { SepaEntry } from "@/lib/adapters/sepa";

// Lastschrifteinzug vorbereiten: Angaben prüfen und aus offenen Forderungen und Mandaten die Einzüge bilden.

const DAY = 86_400_000;

/** Prüfziffer nach ISO 7064 (Mod 97-10), wie bei IBAN und Gläubiger-ID */
function mod97(s: string): number {
  let r = 0;
  for (const c of s) for (const d of String(parseInt(c, 36))) r = (r * 10 + Number(d)) % 97;
  return r;
}
export const cleanIban = (s: string | null | undefined) => (s ?? "").replace(/\s/g, "").toUpperCase();

export function isValidIban(iban: string | null | undefined): boolean {
  const s = cleanIban(iban);
  return /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s) && (!s.startsWith("DE") || s.length === 22) && mod97(s.slice(4) + s.slice(0, 4)) === 1;
}

/** Gläubiger-Identifikationsnummer, z. B. DE98ZZZ09999999999; die Geschäftsbereichskennung (Stelle 5–7) zählt nicht zur Prüfziffer. */
export function isValidCreditorId(id: string | null | undefined): boolean {
  const s = cleanIban(id);
  return /^[A-Z]{2}\d{2}[A-Z0-9]{3}[A-Z0-9]{1,28}$/.test(s) && (!s.startsWith("DE") || s.length === 18) && mod97(s.slice(7) + s.slice(0, 4)) === 1;
}

/** Frühester sinnvoller Einzugstag: übernächster Tag oder später, nur Bankarbeitstage (Einreichung bis zum Vortag). */
export function nextCollectionDate(from: Date): Date {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()) + 2 * DAY);
  while (!isWorkday(d)) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

/** Einzugstag aus dem Formular; null = kein Datum, nicht mehr rechtzeitig oder kein Bankarbeitstag */
export function parseCollectionDate(raw: string | null | undefined, today: Date): Date | null {
  if (!raw) return nextCollectionDate(today);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : null;
  if (!d || Number.isNaN(+d) || !isWorkday(d)) return null;
  return +d >= Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) + DAY ? d : null;
}

export type DebitCharge = {
  /** Vertrag (bzw. Teilfläche): je Vertrag ein Einzug */
  group: string;
  label: string;
  personIds: string[];
  period: Date;
  dueDate: Date;
  open: number;
};
export type DebitMandate = { personId: string; iban: string; mandateRef: string; signedDate: Date; active: boolean; debtorName: string };
export type DebitPlan = {
  entries: (SepaEntry & { label: string })[];
  /** Verträge mit Mandat und fälliger Forderung, die trotzdem nicht eingezogen werden */
  skipped: { label: string; debtorName: string; reason: "iban" | "signed" }[];
  total: number;
};

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Einzüge zum Stichtag: je Vertrag die Summe der bis dahin fälligen offenen Forderungen, über genau ein Mandat.
 * Haben mehrere Mieter eines Vertrags ein Mandat, zählt das zuletzt unterschriebene; sonst würde jeder die ganze Miete zahlen.
 */
export function planDebit(charges: DebitCharge[], mandates: DebitMandate[], collection: Date, today: Date): DebitPlan {
  const groups = new Map<string, DebitCharge[]>();
  for (const c of charges) {
    if (c.open <= 0.005 || c.dueDate > collection) continue;
    groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  }
  const plan: DebitPlan = { entries: [], skipped: [], total: 0 };
  for (const [group, list] of groups) {
    const persons = new Set(list.flatMap((c) => c.personIds));
    const own = mandates.filter((m) => m.active && persons.has(m.personId)).sort((a, b) => +b.signedDate - +a.signedDate);
    if (!own.length) continue; // zahlt per Überweisung
    const { label } = list[0];
    const signed = own.filter((m) => m.mandateRef.trim() && m.signedDate <= today);
    const mandate = signed.find((m) => isValidIban(m.iban));
    if (!mandate) {
      plan.skipped.push({ label, debtorName: own[0].debtorName, reason: signed.length ? "iban" : "signed" });
      continue;
    }
    const amount = cents(list.reduce((s, c) => s + c.open, 0));
    const months = [...new Set(list.map((c) => c.period.toISOString().slice(0, 7)))].sort().map((m) => `${m.slice(5)}/${m.slice(0, 4)}`);
    plan.entries.push({
      label,
      mandateRef: mandate.mandateRef.trim(),
      signedDate: mandate.signedDate.toISOString().slice(0, 10),
      iban: cleanIban(mandate.iban),
      debtorName: mandate.debtorName,
      amount,
      endToEndId: `${group.replace(/[^A-Za-z0-9]/g, "").slice(-20)}-${collection.toISOString().slice(0, 10).replace(/-/g, "")}`,
      reference: `${label} ${months.length > 3 ? `${months[0]} - ${months.at(-1)}` : months.join(", ")}`,
    });
    plan.total = cents(plan.total + amount);
  }
  return plan;
}

export type Creditor = { name: string; iban: string; id: string };
export type CreditorProblem = "creditorId" | "creditorIban" | "creditorName";

/** Fehlende oder ungültige Angaben des Gläubigers; leer = vollständig */
export function creditorProblems(c: { name?: string | null; iban?: string | null; id?: string | null }): CreditorProblem[] {
  return [
    ...(c.name?.trim() ? [] : ["creditorName" as const]),
    ...(isValidIban(c.iban) ? [] : ["creditorIban" as const]),
    ...(isValidCreditorId(c.id) ? [] : ["creditorId" as const]),
  ];
}
