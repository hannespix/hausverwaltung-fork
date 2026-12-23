"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { money } from "@/lib/format";
import { getTenantCurrency } from "@/lib/tenant-currency";
import type { ActionState } from "@/lib/schemas";
import { allocateOldestFirst, toCents } from "@/lib/payment-allocation";

const schema = z.object({
  leaseId: z.string().min(1),
  date: z.coerce.date(),
  // Zahlenfeld: gleiche Umrechnung wie die Vorschau im Dialog (Punkt ist hier immer Dezimalpunkt)
  amount: z.string().trim().transform((v) => Number(v.replace(",", "."))).refine((n) => Number.isFinite(n) && toCents(n) > 0 && n < 1e8, "Betrag muss größer als 0 sein"),
  accountId: z.string().trim().optional().transform((v) => v || null),
  reference: z.string().trim().max(500).optional().transform((v) => v || null),
});

/**
 * Zahlung eines Mieters erfassen und auf die offenen Forderungen des Vertrags verteilen, älteste Fälligkeit zuerst.
 * Je Forderung entsteht eine Teilbuchung (wie bei der Aufteilung einer Bankbuchung, #106); ein Rest bleibt als
 * Teilbuchung ohne Sollstellung unter den Kontobewegungen frei.
 */
export async function recordLeasePayment(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const r = schema.safeParse(Object.fromEntries(fd));
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Ungültige Eingabe" };
  const { leaseId, accountId, reference, date } = r.data;
  const tenantId = user.tenantId;
  const [lease, account] = await Promise.all([
    prisma.lease.findFirst({
      where: { id: leaseId, tenantId },
      select: { id: true, unit: { select: { label: true } }, renters: { select: { person: { select: { firstName: true, lastName: true } } } } },
    }),
    accountId ? prisma.account.findFirst({ where: { id: accountId, tenantId }, select: { id: true } }) : null,
  ]);
  if (!lease) return { error: "Mietvertrag nicht gefunden" };
  if (accountId && !account) return { error: "Konto nicht gefunden" };
  const counterparty = lease.renters.map((x) => `${x.person.firstName} ${x.person.lastName}`.trim()).join(", ") || null;

  const { plan, id } = await prisma.$transaction(async (tx) => {
    // Forderungen sperren: zwei gleichzeitig erfasste Zahlungen dürfen nicht denselben offenen Betrag tilgen
    await tx.$queryRaw`SELECT id FROM "Charge" WHERE "tenantId" = ${tenantId} AND "leaseId" = ${leaseId} ORDER BY id FOR UPDATE`;
    const charges = await tx.charge.findMany({
      where: { tenantId, leaseId },
      select: { id: true, amount: true, payments: { select: { amount: true } } },
      orderBy: [{ dueDate: "asc" }, { period: "asc" }, { type: "asc" }, { id: "asc" }],
    });
    const plan = allocateOldestFirst(
      toCents(r.data.amount),
      charges.map((c) => ({ id: c.id, openCents: toCents(Number(c.amount)) - c.payments.reduce((s, p) => s + toCents(Number(p.amount)), 0) })),
    );
    const parts = [...plan.allocations.map((a) => ({ chargeId: a.chargeId as string | null, cents: a.cents })), ...(plan.restCents ? [{ chargeId: null, cents: plan.restCents }] : [])];
    const base = { tenantId, accountId, date, direction: "EINGANG" as const, reference, counterparty, reviewedAt: new Date() }; // von Hand erfasst = geprüft
    const root = await tx.payment.create({ data: { ...base, chargeId: parts[0].chargeId, amount: parts[0].cents / 100 }, select: { id: true } });
    for (const p of parts.slice(1)) await tx.payment.create({ data: { ...base, chargeId: p.chargeId, amount: p.cents / 100, splitFromId: root.id } });
    return { plan, id: root.id };
  });

  const currency = await getTenantCurrency(tenantId);
  const fmt = (cents: number) => money(cents / 100, "de", currency);
  await audit(user, "CREATE", "Payment", id, `${lease.unit.label}: ${fmt(toCents(r.data.amount))}`);
  revalidatePath("/", "layout");
  const n = plan.allocations.length;
  const done = n ? `${fmt(plan.allocations.reduce((s, a) => s + a.cents, 0))} auf ${n} ${n === 1 ? "Forderung" : "Forderungen"} gebucht` : "Zahlung erfasst";
  // ok + error = Hinweis im Toast (wie beim Import)
  return { ok: true, error: plan.restCents ? `${done}, ${fmt(plan.restCents)} Überzahlung ohne Zuordnung (Finanzen, Kontobewegungen)` : done };
}
