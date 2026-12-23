import { prisma } from "@/lib/prisma";
import { cleanIban, planDebit, type DebitMandate, type DebitPlan } from "@/lib/sepa-debit";

/** Angaben des Gläubigers für den Lastschrifteinzug: eigener Name oder Mandantenname, IBAN des gewählten Kontos. */
export async function loadCreditor(tenantId: string) {
  const t = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, currency: true, sepaCreditorId: true, sepaCreditorName: true, sepaAccountId: true },
  });
  if (!t) return null;
  const account = t.sepaAccountId
    ? await prisma.account.findFirst({ where: { id: t.sepaAccountId, tenantId }, select: { id: true, name: true, iban: true } })
    : null;
  return { currency: t.currency, name: t.sepaCreditorName || t.name, ownName: t.sepaCreditorName, id: cleanIban(t.sepaCreditorId), account, iban: cleanIban(account?.iban) };
}

/** Einzüge zum Stichtag aus den offenen Forderungen aller Verträge, zu denen es ein aktives Mandat gibt. */
export async function loadDebitPlan(tenantId: string, collection: Date, today: Date): Promise<DebitPlan> {
  const rows = await prisma.sepaMandate.findMany({
    where: { tenantId, active: true },
    include: { person: { select: { firstName: true, lastName: true, iban: true, accountHolder: true } } },
  });
  if (!rows.length) return { entries: [], skipped: [], total: 0 };
  const mandates: DebitMandate[] = rows.map((m) => ({
    personId: m.personId, iban: m.iban, mandateRef: m.mandateRef, signedDate: m.signedDate, active: m.active,
    // Kontoinhaber, wenn das Mandat für das hinterlegte Konto gilt
    debtorName: (cleanIban(m.person.iban) === cleanIban(m.iban) && m.person.accountHolder) || `${m.person.firstName} ${m.person.lastName}`.trim(),
  }));
  const withMandate = { personId: { in: [...new Set(rows.map((m) => m.personId))] } };
  const charges = await prisma.charge.findMany({
    where: {
      tenantId,
      dueDate: { lte: collection },
      OR: [{ lease: { renters: { some: withMandate } } }, { areaAllocation: withMandate }, { areaAllocation: { lease: { renters: { some: withMandate } } } }],
    },
    select: {
      id: true, amount: true, period: true, dueDate: true,
      payments: { select: { amount: true } },
      lease: { select: { id: true, renters: { select: { personId: true } }, unit: { select: { label: true, building: { select: { property: { select: { name: true } } } } } } } },
      areaAllocation: { select: { id: true, label: true, personId: true, property: { select: { name: true } }, lease: { select: { id: true, renters: { select: { personId: true } } } } } },
    },
    orderBy: { dueDate: "asc" },
  });
  return planDebit(
    charges.map((c) => {
      const lease = c.lease ?? c.areaAllocation?.lease;
      return {
        group: lease?.id ?? c.areaAllocation?.id ?? c.id,
        label: c.lease
          ? `${c.lease.unit.building.property.name} · ${c.lease.unit.label}`
          : [c.areaAllocation?.property.name, c.areaAllocation?.label].filter(Boolean).join(" · "),
        personIds: [...(lease?.renters.map((r) => r.personId) ?? []), ...(c.areaAllocation?.personId ? [c.areaAllocation.personId] : [])],
        period: c.period, dueDate: c.dueDate,
        open: Number(c.amount) - c.payments.reduce((s, p) => s + Number(p.amount), 0),
      };
    }),
    mandates, collection, today,
  );
}
