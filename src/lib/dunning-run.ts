import { dunningDocument, type DunningInput } from "@/lib/dunning";
import { date, money } from "@/lib/format";

// Mahnlauf je Mieter (reine Logik): welche überfälligen Posten jetzt eine weitere Mahnstufe bekommen und der
// gemeinsame Brief dafür. Gleiche Regeln wie die einzelne Mahnung: 14 Tage Abstand, höchstens Stufe 3.

export const DUNNING_MIN_DAYS = 14;
export const DUNNING_MAX_LEVEL = 3;
const DAY = 86_400_000;

export interface DunnableItem {
  id: string;
  level: number;
  lastDunning: Date | null;
}

/** Nächste Stufe eines Postens; `from` = frühestens an diesem Tag, null = jetzt möglich bzw. nie mehr (max). */
export function nextDunning(i: Pick<DunnableItem, "level" | "lastDunning">, now: Date): { level: number; due: boolean; from: Date | null } {
  if (i.level >= DUNNING_MAX_LEVEL) return { level: i.level, due: false, from: null };
  const level = i.level + 1;
  if (!i.lastDunning) return { level, due: true, from: null };
  const from = new Date(i.lastDunning.getTime() + DUNNING_MIN_DAYS * DAY);
  return from <= now ? { level, due: true, from: null } : { level, due: false, from };
}

/** Plan für einen Vertrag: jetzt zu mahnende Posten mit neuer Stufe; sonst ab wann es wieder geht. */
export function planDunning(items: DunnableItem[], now: Date): { items: { id: string; level: number }[]; level: number; from: Date | null } {
  const next = items.map((i) => ({ id: i.id, ...nextDunning(i, now) }));
  const due = next.filter((n) => n.due).map(({ id, level }) => ({ id, level }));
  const waits = next.flatMap((n) => (n.from ? [n.from.getTime()] : []));
  return {
    items: due,
    level: due.reduce((m, n) => Math.max(m, n.level), 0),
    from: due.length === 0 && waits.length ? new Date(Math.min(...waits)) : null,
  };
}

export type CollectiveInput = Omit<DunningInput, "chargeTypeLabel" | "period" | "dueDate" | "open"> & {
  positions: { label: string; period: Date; dueDate: Date; open: number }[];
};

const cents = (n: number) => Math.round(n * 100);

export function collectiveTotal(input: CollectiveInput): number {
  return (input.positions.reduce((s, p) => s + cents(p.open), 0) + cents(input.fee)) / 100;
}

/** Titel wie bei der einzelnen Mahnung (Zahlungserinnerung, 2. Mahnung …). */
export const collectiveTitle = (level: number) =>
  dunningDocument({ level, propertyName: "", unitLabel: "", renterName: "", tenantName: "", chargeTypeLabel: "", period: new Date(0), dueDate: new Date(0), open: 0, fee: 0 }).title;

/** Brieftext mit allen gemahnten Posten eines Mieters; Aufbau wie dunningLetterBody. */
export function collectiveLetterBody(input: CollectiveInput): string {
  const eur = (n: number) => money(n, "de", input.currency, true);
  const items = [
    ...input.positions.map((p) => `${p.label} · ${date(p.period)} (fällig ${date(p.dueDate)}): ${eur(p.open)}`),
    ...(input.fee > 0 ? [`Mahngebühr: ${eur(input.fee)}`] : []),
    `Offener Gesamtbetrag: ${eur(collectiveTotal(input))}`,
  ];
  return [
    `${input.greeting || `Guten Tag ${input.renterName}`},`,
    `für ${input.propertyName} · ${input.unitLabel} ${input.positions.length === 1 ? "ist bei uns folgender Betrag" : "sind bei uns folgende Beträge"} offen:`,
    items.join("\n"),
    "Wir bitten um Ausgleich innerhalb von 14 Tagen" +
      (input.iban ? ` auf das Konto ${input.iban}${input.holder ? ` (${input.holder})` : ""}, Verwendungszweck: ${input.propertyName} ${input.unitLabel}` : "") +
      ". Sollten Sie die Zahlung bereits veranlasst haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.",
    `Mit freundlichen Grüßen\n${input.tenantName}`,
  ].join("\n\n");
}
