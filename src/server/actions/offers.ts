"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { recordTicketUpdate } from "@/lib/ticket-history";
import { parseDecimal, type ActionState } from "@/lib/schemas";
import { findContractor, readInvoice } from "@/lib/invoice-check";
import { dayOrTime, intIn, orNull, dropUpload, storeUpload, str } from "@/server/intake";

// Angebote zu einem Vorgang: erfassen (auch aus PDF), vergleichen, annehmen.

export async function saveOffer(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const id = str(fd, "id");
  const ticket = await prisma.ticket.findFirst({ where: { id: str(fd, "ticketId"), tenantId }, select: { id: true, title: true, propertyId: true, unitId: true } });
  if (!ticket) return { error: "Vorgang nicht gefunden" };
  if (id && !(await prisma.offer.findFirst({ where: { id, tenantId, ticketId: ticket.id }, select: { id: true } }))) return { error: "Angebot nicht gefunden" };
  const contractors = await prisma.contractor.findMany({ where: { tenantId }, select: { id: true, name: true, bankName: true, email: true } });
  let contractor = contractors.find((c) => c.id === str(fd, "contractorId")) ?? null;
  let company = str(fd, "company", 200);
  const typed = str(fd, "amount");
  let amount = typed ? parseDecimal(typed) : NaN;
  if (typed && !(amount > 0)) return { error: "Bitte einen gültigen Betrag eingeben" };
  const file = await storeUpload(tenantId, fd.get("file"), { category: "ANGEBOT", ticketId: ticket.id, propertyId: ticket.propertyId, unitId: ticket.unitId });
  if (file && "error" in file) return { error: file.error };
  if (file?.text) {
    // was nicht eingetippt wurde, aus dem Angebot lesen
    contractor ??= company ? null : findContractor(file.text, contractors);
    if (!typed) amount = readInvoice("", file.text.replace(/angebots?(?:summe|betrag|preis)/gi, "Gesamtbetrag"), contractors).total ?? NaN;
  }
  company ||= contractor?.name ?? "";
  if (!company || !(amount > 0)) {
    if (file) await dropUpload(tenantId, file.id);
    return { error: file ? "Firma oder Betrag ließen sich nicht aus der Datei lesen, bitte eintragen." : "Bitte Firma und Betrag angeben" };
  }
  const data = {
    contractorId: contractor?.id ?? null, company, amount, items: orNull(str(fd, "items", 4000)), startDate: dayOrTime(str(fd, "startDate")),
    warrantyYears: intIn(fd, "warrantyYears", 0, 30), fixedPrice: fd.get("priceKind") !== "estimate", note: orNull(str(fd, "note", 2000)), ...(file ? { documentId: file.id } : {}),
  };
  const o = id ? await prisma.offer.update({ where: { id }, data }) : await prisma.offer.create({ data: { ...data, tenantId, ticketId: ticket.id } });
  await audit(user, id ? "UPDATE" : "CREATE", "Offer", o.id, `${company} · ${ticket.title}`);
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Angebot annehmen: Firma wird beauftragt, offener Vorgang geht in Arbeit. Verschickt nichts an die Firma. */
export async function acceptOffer(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const o = await prisma.offer.findFirst({
    where: { id: str(fd, "id"), tenantId: user.tenantId },
    select: { id: true, ticketId: true, contractorId: true, company: true, ticket: { select: { id: true, title: true, status: true, reporterId: true, reporter: { select: { email: true } } } } },
  });
  if (!o) return;
  const start = o.ticket.status === "OFFEN";
  await prisma.$transaction([
    prisma.offer.updateMany({ where: { ticketId: o.ticketId, tenantId: user.tenantId }, data: { accepted: false } }),
    prisma.offer.update({ where: { id: o.id }, data: { accepted: true } }),
    prisma.ticket.update({ where: { id: o.ticketId }, data: { ...(o.contractorId ? { contractorId: o.contractorId } : {}), ...(start ? { status: "IN_ARBEIT" } : {}) } }),
  ]);
  if (start) await recordTicketUpdate(user.tenantId, user.name, o.ticket, { status: "IN_ARBEIT" });
  await audit(user, "UPDATE", "Offer", o.id, `Angebot angenommen: ${o.company} · ${o.ticket.title}`);
  revalidatePath("/", "layout");
}

export async function deleteOffer(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const r = await prisma.offer.deleteMany({ where: { id: str(fd, "id"), tenantId: user.tenantId } });
  if (r.count) await audit(user, "DELETE", "Offer", str(fd, "id"));
  revalidatePath("/", "layout");
}

/** Vorgeschlagenen Handwerker übernehmen. */
export async function assignContractor(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const c = await prisma.contractor.findFirst({ where: { id: str(fd, "contractorId"), tenantId: user.tenantId }, select: { id: true, name: true } });
  if (!c) return;
  const r = await prisma.ticket.updateMany({ where: { id: str(fd, "ticketId"), tenantId: user.tenantId }, data: { contractorId: c.id } });
  if (r.count) await audit(user, "UPDATE", "Ticket", str(fd, "ticketId"), `Handwerker: ${c.name}`);
  revalidatePath("/", "layout");
}
