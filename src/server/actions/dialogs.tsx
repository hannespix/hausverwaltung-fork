"use server";

// Dialoge auf Abruf (components/lazy-dialog): je Aufruf ein Datensatz mit den Auswahllisten, die der Dialog braucht.
// Die Seiten schicken so nicht mehr je Zeile einen fertigen Dialog mit allen Einheiten, Personen oder Forderungen.

import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { date, money } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { toCents } from "@/lib/payment-allocation";
import { LeaseDialog } from "@/components/lease-dialogs";
import { PersonDialog, UnitDialog } from "@/components/entity-dialogs";
import { TicketDialog, TicketHistoryDialog } from "@/components/ticket-dialogs";
import { DocumentDialog } from "@/components/document-dialog";
import { ChargeDialog, PaymentDialog } from "@/components/finance-dialogs";
import { PaymentEditDialog } from "@/components/payment-dialog-edit";
import { LeasePaymentDialog } from "@/components/lease-payment";
import { unpaidItems } from "@/server/open-items";

const customDefs = (tenantId: string, entity: "LEASE" | "UNIT" | "PERSON") =>
  prisma.customFieldDef.findMany({ where: { tenantId, entity }, orderBy: { createdAt: "asc" }, select: { key: true, label: true } });

const unitOptions = async (tenantId: string) =>
  (await prisma.unit.findMany({
    where: { tenantId },
    select: { id: true, label: true, building: { select: { name: true, property: { select: { name: true } } } } },
    orderBy: { createdAt: "asc" },
  })).map((u) => ({ value: u.id, label: `${u.building.property.name} · ${u.building.name} · ${u.label}` }));

const personOptions = async (tenantId: string) =>
  (await prisma.person.findMany({
    where: { tenantId },
    select: { id: true, firstName: true, lastName: true },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
  })).map((p) => ({ value: p.id, label: `${p.lastName}${p.firstName ? `, ${p.firstName}` : ""}` }));

const accountOptions = async (tenantId: string) =>
  (await prisma.account.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } })).map((a) => ({ value: a.id, label: a.name }));

/** Mietvertrag bearbeiten; ohne id ein neuer Vertrag, "unit:<id>" ein neuer Vertrag für diese Einheit. */
export async function loadLeaseDialog(id: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  const defs = await customDefs(tenantId, "LEASE");
  if (!id) {
    const [units, persons] = await Promise.all([unitOptions(tenantId), personOptions(tenantId)]);
    return <LeaseDialog units={units} persons={persons} customDefs={defs} />;
  }
  if (id.startsWith("unit:")) {
    const unit = await prisma.unit.findFirst({ where: { id: id.slice(5), tenantId }, select: { id: true } });
    return unit && <LeaseDialog presetUnitId={unit.id} persons={await personOptions(tenantId)} customDefs={defs} />;
  }
  const [l, units] = await Promise.all([prisma.lease.findFirst({ where: { id, tenantId } }), unitOptions(tenantId)]);
  if (!l) return null;
  return (
    <LeaseDialog
      units={units}
      customDefs={defs}
      lease={{
        id: l.id,
        unitId: l.unitId,
        startDate: l.startDate,
        endDate: l.endDate,
        rentCold: String(l.rentCold),
        personCount: l.personCount,
        noticePeriodM: l.noticePeriodM,
        paymentReference: l.paymentReference,
        note: l.note,
        custom: (l.custom as Record<string, string>) ?? {},
      }}
    />
  );
}

export async function loadUnitDialog(id: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  const [u, defs] = await Promise.all([prisma.unit.findFirst({ where: { id, tenantId } }), customDefs(tenantId, "UNIT")]);
  if (!u) return null;
  return (
    <UnitDialog
      buildingId={u.buildingId}
      customDefs={defs}
      unit={{
        id: u.id,
        label: u.label,
        type: u.type,
        area: String(u.area),
        rooms: u.rooms ? String(u.rooms) : undefined,
        mea: u.mea != null ? String(u.mea) : undefined,
        excludeFromOccupancy: u.excludeFromOccupancy,
        wohnlage: u.wohnlage,
        rentIndexAdjust: u.rentIndexAdjust != null ? String(u.rentIndexAdjust) : undefined,
        rentIndexNote: u.rentIndexNote,
        custom: (u.custom as Record<string, string>) ?? {},
      }}
    />
  );
}

export async function loadPersonDialog(id: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  const [p, defs] = await Promise.all([prisma.person.findFirst({ where: { id, tenantId } }), customDefs(tenantId, "PERSON")]);
  if (!p) return null;
  return (
    <PersonDialog
      customDefs={defs}
      person={{
        id: p.id,
        firstName: p.firstName,
        lastName: p.lastName,
        salutation: p.salutation,
        email: p.email,
        phone: p.phone,
        type: p.type,
        note: p.note,
        iban: p.iban,
        accountHolder: p.accountHolder,
        address: p.address,
        custom: (p.custom as Record<string, string>) ?? {},
      }}
    />
  );
}

/** Vorgang bearbeiten oder, ohne id, neu anlegen. */
export async function loadTicketDialog(id: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  const now = new Date();
  const [tk, contractors, users] = await Promise.all([
    id
      ? prisma.ticket.findFirst({
          where: { id, tenantId },
          include: {
            property: { select: { id: true, name: true } },
            unit: {
              select: {
                id: true, label: true,
                building: { select: { property: { select: { id: true, name: true } } } },
                leases: {
                  where: { startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gte: now } }] },
                  select: { renters: { select: { person: { select: { firstName: true, lastName: true } } } } },
                  take: 1,
                },
              },
            },
          },
        })
      : null,
    prisma.contractor.findMany({ where: { tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true, trade: true } }),
    prisma.user.findMany({ where: { tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  if (id && !tk) return null;
  const property = tk?.unit?.building.property ?? tk?.property;
  return (
    <TicketDialog
      contractors={contractors.map((c) => ({ value: c.id, label: `${c.name} (${c.trade})` }))}
      users={users.map((u) => ({ value: u.id, label: u.name }))}
      place={
        property
          ? {
              propertyId: property.id,
              property: property.name,
              unitId: tk?.unit?.id ?? null,
              unit: tk?.unit?.label ?? null,
              tenants: (tk?.unit?.leases[0]?.renters ?? []).map((r) => `${r.person.firstName} ${r.person.lastName}`.trim()).join(", "),
            }
          : null
      }
      ticket={
        tk
          ? {
              id: tk.id,
              title: tk.title,
              description: tk.description,
              category: tk.category,
              priority: tk.priority,
              status: tk.status,
              propertyId: tk.propertyId,
              unitId: tk.unitId,
              contractorId: tk.contractorId,
              assigneeId: tk.assigneeId,
              dueDate: tk.dueDate,
              reminderDate: tk.reminderDate,
              visitAt: tk.visitAt,
              hasReporter: !!tk.reporterId,
            }
          : undefined
      }
    />
  );
}

const uploadPreset = z.object({
  link: z.string(),
  propertyId: z.string().nullish(),
  unitId: z.string().nullish(),
  personId: z.string().nullish(),
  category: z.string().optional(),
});

/** Dokument an einem Vorgang hochladen (LinkedDocs); preset = feste Zuordnung als JSON, geprüft beim Hochladen. */
export async function loadUploadDialog(preset: string): Promise<ReactNode> {
  await requireWriter();
  return <DocumentDialog properties={[]} units={[]} persons={[]} preset={uploadPreset.parse(JSON.parse(preset))} />;
}

/** Verlauf eines Vorgangs mit Kommentarfeld. */
export async function loadTicketHistoryDialog(id: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  const tk = await prisma.ticket.findFirst({
    where: { id, tenantId },
    select: {
      id: true, title: true, reporterId: true,
      updates: { orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true, author: true, status: true, visitAt: true, message: true } },
    },
  });
  return tk && <TicketHistoryDialog ticketId={tk.id} title={tk.title} hasReporter={!!tk.reporterId} updates={tk.updates} />;
}

/** Sollstellung bearbeiten; ohne id von Hand anlegen. */
export async function loadChargeDialog(id: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  if (id) {
    const c = await prisma.charge.findFirst({ where: { id, tenantId }, select: { id: true, period: true, dueDate: true, amount: true, description: true } });
    return (
      c && (
        <ChargeDialog
          charge={{ ...c, period: c.period.toISOString().slice(0, 10), dueDate: c.dueDate.toISOString().slice(0, 10), amount: String(c.amount) }}
        />
      )
    );
  }
  const leases = await prisma.lease.findMany({
    where: { tenantId },
    select: { id: true, unit: { select: { label: true, building: { select: { property: { select: { name: true } } } } } } },
  });
  return <ChargeDialog leases={leases.map((l) => ({ value: l.id, label: `${l.unit.building.property.name} · ${l.unit.label}` }))} />;
}

/** Zahlung zu einer Sollstellung: offener Betrag und nicht zugeordnete Eingänge (Bank-Sync/Import) zur Auswahl (#106). */
export async function loadPaymentDialog(chargeId: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  const [charge, accounts, unassigned, locale, currency] = await Promise.all([
    prisma.charge.findFirst({ where: { id: chargeId, tenantId }, select: { id: true, amount: true, payments: { select: { amount: true } } } }),
    accountOptions(tenantId),
    // ponytail: die neuesten 300; ältere über die Suche in Kontobewegungen + Bearbeiten.
    prisma.payment.findMany({
      where: { tenantId, direction: "EINGANG", chargeId: null },
      select: { id: true, date: true, amount: true, counterparty: true, reference: true },
      orderBy: { date: "desc" },
      take: 300,
    }),
    getLocale(),
    getTenantCurrency(tenantId),
  ]);
  if (!charge) return null;
  const df = await getDateLocale(locale);
  const open = Math.max(0, toCents(Number(charge.amount)) - charge.payments.reduce((s, p) => s + toCents(Number(p.amount)), 0));
  // passende Beträge zuerst, sonst neueste zuerst (#106)
  const existing = unassigned
    .sort((a, b) => Number(toCents(Number(b.amount)) === open) - Number(toCents(Number(a.amount)) === open))
    .map((p) => ({
      value: p.id,
      label: [date(p.date, df), money(Number(p.amount), locale, currency), p.counterparty, p.reference].filter(Boolean).join(" · "),
    }));
  return <PaymentDialog chargeId={charge.id} defaultAmount={open / 100} accounts={accounts} existing={existing} />;
}

/** Kontobewegung bearbeiten: Notiz, Belege und Zuordnung zu offenen Sollstellungen (#23, #106). */
export async function loadPaymentEditDialog(id: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  const p = await prisma.payment.findFirst({
    where: { id, tenantId },
    select: {
      id: true, note: true, amount: true, chargeId: true, direction: true,
      documents: { select: { id: true } },
      splits: { select: { amount: true, chargeId: true } },
      splitFrom: { select: { amount: true, chargeId: true, splits: { select: { amount: true, chargeId: true } } } },
    },
  });
  if (!p) return null;
  const [documents, currency, locale, t] = await Promise.all([
    prisma.document.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { createdAt: "desc" } }),
    getTenantCurrency(tenantId),
    getLocale(),
    getTranslations("chargeType"),
  ]);
  const df = await getDateLocale(locale);

  // Zuordnung einer Buchung (#106): alle Teile der ursprünglichen Buchung; offener Betrag je Sollstellung
  // ohne den Anteil dieser Buchung, damit er beim Bearbeiten wieder verfügbar ist.
  const parts = p.splitFrom ? [p.splitFrom, ...p.splitFrom.splits] : [p, ...p.splits];
  const mine = new Map<string, number>();
  for (const x of parts) if (x.chargeId) mine.set(x.chargeId, (mine.get(x.chargeId) ?? 0) + toCents(Number(x.amount)));
  const total = parts.reduce((s, x) => s + toCents(Number(x.amount)), 0) / 100;

  let charges: { value: string; label: string; open: number }[] | undefined;
  if (p.direction === "EINGANG") {
    const unpaid = await unpaidItems(tenantId);
    const open = new Map(unpaid.map((i) => [i.id, toCents(i.open)]));
    const rows = await prisma.charge.findMany({
      where: { tenantId, id: { in: [...new Set([...open.keys(), ...mine.keys()])] } },
      select: {
        id: true, type: true, period: true, dueDate: true, amount: true,
        lease: { select: { unit: { select: { label: true, building: { select: { property: { select: { name: true } } } } } } } },
      },
    });
    charges = rows
      // bereits zugeordnete zuerst, dann älteste Fälligkeit
      .sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id)) || a.dueDate.getTime() - b.dueDate.getTime())
      .map((c) => ({
        value: c.id,
        label: [
          date(c.period, df),
          c.lease ? `${c.lease.unit.building.property.name} · ${c.lease.unit.label}` : null,
          t(c.type),
          money(Number(c.amount), locale, currency),
        ].filter(Boolean).join(" · "),
        open: ((open.get(c.id) ?? 0) + (mine.get(c.id) ?? 0)) / 100,
      }));
  }
  return (
    <PaymentEditDialog
      payment={{
        id: p.id, note: p.note, documentIds: p.documents.map((d) => d.id), total,
        allocations: [...mine].map(([chargeId, cents]) => ({ chargeId, amount: cents / 100 })),
      }}
      documents={documents}
      charges={charges}
      currency={currency}
    />
  );
}

/** Zahlung des Mieters auf die ältesten offenen Forderungen des Vertrags verteilen. */
export async function loadLeasePaymentDialog(leaseId: string): Promise<ReactNode> {
  const { tenantId } = await requireWriter();
  const lease = await prisma.lease.findFirst({
    where: { id: leaseId, tenantId },
    select: { id: true, unit: { select: { label: true } }, renters: { select: { person: { select: { firstName: true, lastName: true } } } } },
  });
  if (!lease) return null;
  const [items, accounts, currency, locale, t] = await Promise.all([
    unpaidItems(tenantId, leaseId),
    accountOptions(tenantId),
    getTenantCurrency(tenantId),
    getLocale(),
    getTranslations(),
  ]);
  const df = await getDateLocale(locale);
  const who = lease.renters.map((r) => `${r.person.firstName} ${r.person.lastName}`.trim()).join(", ") || lease.unit.label;
  return (
    <LeasePaymentDialog
      leaseId={lease.id}
      title={t("leasePayment.title", { who })}
      claims={items.map((i) => ({ id: i.id, label: `${t(`chargeType.${i.type}`)} ${date(i.period, df)}`, openCents: toCents(i.open), overdue: i.status === "OVERDUE" }))}
      accounts={accounts}
      today={new Date().toISOString().slice(0, 10)}
      currency={currency}
    />
  );
}
