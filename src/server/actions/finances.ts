"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import {
  accountSchema,
  chargeSchema,
  chargeUpdateSchema,
  paymentSchema,
  mandateSchema,
  generateSchema,
  parsePointDecimal,
  type ActionState,
} from "@/lib/schemas";
import { importCamtStatement } from "@/lib/bank-booking";
import { assignPayment, assignToCharge, editPayment, deletePayment as removePayment } from "@/lib/payment-edit";
import { isValidIban } from "@/lib/sepa-debit";
import { ensureDefaultAccounts } from "@/lib/accounts";
import { chargeMonth } from "@/lib/api-ops";
import { audit } from "@/lib/audit";
import { saveFile } from "@/lib/storage";
import { money } from "@/lib/format";
import { dunningFor } from "@/server/dunning";
import { DUNNING_FEE, nextDunning } from "@/lib/dunning";
import { queueEmails } from "@/server/outbox";

// Standard-Kontenrahmen für den Mandanten anlegen (idempotent).
export async function seedDefaultAccounts(): Promise<void> {
  const user = await requireWriter();
  await ensureDefaultAccounts(prisma, user.tenantId);
  revalidatePath("/", "layout");
}

function fail(msg?: string): ActionState {
  return { error: msg ?? "Ungültige Eingabe" };
}
function done(): ActionState {
  revalidatePath("/", "layout");
  return { ok: true };
}

// --- Account ---
export async function createAccount(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const r = accountSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return fail(r.error.issues[0]?.message);
  const acc = await prisma.account.create({ data: { ...r.data, tenantId: user.tenantId } });
  await audit(user, "CREATE", "Account", acc.id, `${acc.name}${acc.iban ? ` ${acc.iban}` : ""}`);
  return done();
}
export async function updateAccount(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const id = String(fd.get("id") ?? "");
  const r = accountSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return fail(r.error.issues[0]?.message);
  const acc = await prisma.account.findFirst({ where: { id, tenantId: user.tenantId }, select: { id: true } });
  if (!acc) return fail("Konto nicht gefunden");
  await prisma.account.update({ where: { id: acc.id }, data: { name: r.data.name, type: r.data.type, iban: r.data.iban ?? null } });
  await audit(user, "UPDATE", "Account", acc.id, `${r.data.name}${r.data.iban ? ` ${r.data.iban}` : ""}`);
  return done();
}
export async function deleteAccount(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const id = String(fd.get("id") ?? "");
  const { count } = await prisma.account.deleteMany({ where: { id, tenantId: user.tenantId } });
  if (count) await audit(user, "DELETE", "Account", id);
  revalidatePath("/", "layout");
}

// --- Charge (manuell) ---
export async function createCharge(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const r = chargeSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return fail(r.error.issues[0]?.message);
  if (r.data.leaseId) {
    const lease = await prisma.lease.findFirst({ where: { id: r.data.leaseId, tenantId: user.tenantId }, select: { id: true } });
    if (!lease) return fail("Vertrag nicht gefunden");
  }
  const charge = await prisma.charge.create({ data: { ...r.data, tenantId: user.tenantId } });
  await audit(user, "CREATE", "Charge", charge.id, `${r.data.type} ${r.data.period.toISOString().slice(0, 7)}: ${r.data.amount}`);
  return done();
}
// Zeitraum, Fälligkeit, Betrag, Text korrigieren (#132) statt löschen und neu anlegen
export async function updateCharge(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const id = String(fd.get("id") ?? "");
  const r = chargeUpdateSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return fail(r.error.issues[0]?.message);
  const charge = await prisma.charge.findFirst({ where: { id, tenantId: user.tenantId }, select: { id: true, payments: { select: { amount: true } } } });
  if (!charge) return fail("Sollstellung nicht gefunden");
  await prisma.charge.update({ where: { id: charge.id }, data: { ...r.data, description: r.data.description ?? null } });
  await audit(user, "UPDATE", "Charge", id, `${r.data.amount}`);
  revalidatePath("/", "layout");
  const paid = charge.payments.reduce((s, p) => s + Number(p.amount), 0);
  // ok + error = Hinweis im Toast (wie beim Import)
  return { ok: true, ...(r.data.amount < paid - 0.005 ? { error: "Gespeichert. Der neue Betrag liegt unter dem bereits gezahlten." } : {}) };
}
export async function deleteCharge(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const charge = await prisma.charge.findFirst({
    where: { id: String(fd.get("id") ?? ""), tenantId: user.tenantId },
    select: { id: true, type: true, period: true, amount: true },
  });
  if (charge) {
    await prisma.charge.delete({ where: { id: charge.id } });
    await audit(user, "DELETE", "Charge", charge.id, `${charge.type} ${charge.period.toISOString().slice(0, 7)}: ${charge.amount}`);
  }
  revalidatePath("/", "layout");
}

// --- Sollstellungslauf: Miete für aktive Verträge eines Monats ---
export async function generateCharges(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const r = generateSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return fail(r.error.issues[0]?.message);
  const [y, m] = r.data.month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const last = new Date(Date.UTC(y, m, 0));

  const created = await chargeMonth(user.tenantId, y, m);
  // Nichts angelegt: im Dialog stehen lassen statt „gespeichert“ (#106), mit dem Grund.
  if (created === 0) {
    // gleiche Bedingung wie generateAreaCharges: im Monat aktive Teilflächen mit €/m²
    const activeAreas = await prisma.areaAllocation.count({
      where: {
        tenantId: user.tenantId,
        outdoor: false,
        pricePerSqm: { not: null },
        from: { lte: last },
        OR: [{ to: null }, { to: { gte: first } }],
        property: { areaModel: true },
      },
    });
    const activeLeases = await prisma.lease.count({
      where: { tenantId: user.tenantId, startDate: { lte: last }, OR: [{ endDate: null }, { endDate: { gte: first } }] },
    });
    return fail(
      activeLeases === 0 && activeAreas === 0
        ? `Kein Mietverhältnis ist im ${r.data.month} aktiv. Beginn und Ende der Verträge prüfen.`
        : "Keine neuen Sollstellungen: für diesen Monat sind schon alle angelegt.",
    );
  }
  await audit(user, "CREATE", "Charge", null, `Sollstellungslauf ${r.data.month}: ${created}`);
  return done();
}

// --- Payment ---
export async function createPayment(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  // Vorhandene Kontobewegung (Bank-Sync/Import) der Sollstellung zuordnen statt doppelt zu buchen (#106).
  const existingId = String(fd.get("existingPaymentId") ?? "");
  if (existingId) {
    // Größere Buchung: nur der offene Betrag geht an die Sollstellung, der Rest bleibt frei (#106).
    const r = await assignToCharge(user.tenantId, existingId, String(fd.get("chargeId") ?? ""));
    if ("error" in r) return fail(r.error);
    await audit(user, "UPDATE", "Payment", existingId, `Sollstellung ${String(fd.get("chargeId") ?? "")} zugeordnet`);
    return done();
  }
  const r = paymentSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return fail(r.error.issues[0]?.message);
  // Zugehörigkeit prüfen (Charge/Account des Mandanten)
  if (r.data.chargeId) {
    const c = await prisma.charge.findFirst({ where: { id: r.data.chargeId, tenantId: user.tenantId }, select: { id: true } });
    if (!c) return fail("Sollstellung nicht gefunden");
  }
  if (r.data.accountId) {
    const a = await prisma.account.findFirst({ where: { id: r.data.accountId, tenantId: user.tenantId }, select: { id: true } });
    if (!a) return fail("Konto nicht gefunden");
  }
  const payment = await prisma.payment.create({ data: { ...r.data, tenantId: user.tenantId, reviewedAt: new Date() } }); // von Hand erfasst = geprüft
  await audit(user, "CREATE", "Payment", payment.id, `${r.data.direction} ${r.data.date.toISOString().slice(0, 10)}: ${r.data.amount}`);
  return done();
}
export async function deletePayment(fd: FormData): Promise<{ error?: string }> {
  const user = await requireWriter();
  const id = String(fd.get("id") ?? "");
  const p = await prisma.payment.findFirst({ where: { id, tenantId: user.tenantId }, select: { amount: true, date: true, direction: true } });
  // Teilbetrag (#106) löschen: Betrag geht zurück an die ursprüngliche Buchung
  const r = await removePayment(user.tenantId, id);
  if ("error" in r) return { error: r.error };
  await audit(user, "DELETE", "Payment", id, p ? `${p.direction} ${p.date.toISOString().slice(0, 10)}: ${p.amount}` : undefined);
  revalidatePath("/", "layout");
  return {};
}

// Kontobewegung: Notiz + verknüpfte Belege/Dokumente setzen (#23), Zuordnung ändern/lösen und
// Überzahlung als Teilbetrag einer weiteren Sollstellung zuordnen (#106). Gleiche Regeln wie die API (#131).
export async function updatePaymentDetails(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const id = String(fd.get("id") ?? "");
  const r = await editPayment(user.tenantId, id, {
    note: String(fd.get("note") ?? "").trim() || null,
    documentIds: [...new Set(fd.getAll("documentIds").map(String).filter(Boolean))],
  });
  if ("error" in r) return fail(r.error);
  // Zuordnung zu einer oder mehreren Sollstellungen (#106): Felder alloc.<chargeId> = Betrag
  if (fd.get("assign") === "1") {
    const allocations = [...fd.entries()]
      .filter(([k]) => k.startsWith("alloc."))
      .map(([k, v]) => ({ chargeId: k.slice("alloc.".length), amount: parsePointDecimal(String(v)) }));
    const a = await assignPayment(user.tenantId, id, allocations);
    if ("error" in a) return fail(a.error);
    await audit(user, "UPDATE", "Payment", id, allocations.length ? `Zugeordnet: ${allocations.map((x) => `${x.amount} an ${x.chargeId}`).join(", ")}` : "Zuordnung gelöst");
  } else {
    await audit(user, "UPDATE", "Payment", id, "Notiz/Belege");
  }
  return done();
}

// --- SEPA-Mandat ---
export async function createMandate(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const r = mandateSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return fail(r.error.issues[0]?.message);
  const p = await prisma.person.findFirst({ where: { id: r.data.personId, tenantId: user.tenantId }, select: { id: true } });
  if (!p) return fail("Person nicht gefunden");
  if (!isValidIban(r.data.iban)) return fail("IBAN ist ungültig");
  const mandate = await prisma.sepaMandate.create({ data: { ...r.data, tenantId: user.tenantId } });
  await audit(user, "CREATE", "SepaMandate", mandate.id, `${r.data.mandateRef} ${r.data.iban}`);
  return done();
}
export async function deleteMandate(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const id = String(fd.get("id") ?? "");
  const { count } = await prisma.sepaMandate.deleteMany({ where: { id, tenantId: user.tenantId } });
  if (count) await audit(user, "DELETE", "SepaMandate", id);
  revalidatePath("/", "layout");
}

// --- camt.053 Bankimport: Duplikate überspringen, Eingänge nur bei passendem Zahler zuordnen (#92) ---
export async function importCamt(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Keine Datei");
  const r = await importCamtStatement(user.tenantId, String(fd.get("accountId") ?? "") || null, await file.text());
  if ("error" in r) return fail(r.error);
  await audit(user, "CREATE", "Payment", null, `Kontoauszug importiert: ${r.imported} neu, ${r.skipped} vorhanden, ${r.matched} zugeordnet`);
  revalidatePath("/", "layout");
  return { ok: true, error: `${r.imported} Buchungen übernommen, ${r.skipped} schon vorhanden, ${r.matched} zugeordnet` };
}

// --- Mahnung: nächste Stufe für überfällige Sollstellung ---
export async function createDunning(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const chargeId = String(fd.get("chargeId") ?? "");
  const charge = await prisma.charge.findFirst({
    where: { id: chargeId, tenantId: user.tenantId },
    include: { dunnings: { select: { level: true, date: true } } },
  });
  if (!charge) return fail("Sollstellung nicht gefunden");

  // Nächste Stufe erst nach Ablauf der Frist seit der letzten Mahnung.
  const next = nextDunning(charge.dunnings, new Date());
  if (!("level" in next)) {
    return {
      error: `Letzte Mahnung vor ${next.days} Tag(en) erstellt. Nächste Mahnstufe frühestens in ${next.remaining} Tag(en) möglich.`,
    };
  }
  const { level } = next;
  const notice = await prisma.dunningNotice.create({
    data: { tenantId: user.tenantId, chargeId, level, fee: DUNNING_FEE[level] ?? 0 },
  });
  await audit(user, "CREATE", "DunningNotice", notice.id, `Mahnstufe ${level}, Sollstellung ${chargeId}`);
  revalidatePath("/", "layout");
  return { ok: true };
}

// --- Mahnung als PDF an den Mieter mailen (Entwurf im Postausgang) + Ablage ---
export async function emailDunning(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const chargeId = String(fd.get("chargeId") ?? "");
  const res = await dunningFor(user.tenantId, chargeId);
  if (!res) return fail("Sollstellung nicht gefunden");
  const { lease, property, renter, total } = res;
  if (!renter?.email) return fail("Kein Mieter mit E-Mail-Adresse hinterlegt.");
  const title = res.doc.title;
  const pdf = await res.pdf();
  const name = `${title} - ${lease.unit.label}.pdf`;
  const storageKey = await saveFile(pdf, name);
  const doc = await prisma.document.create({
    data: {
      tenantId: user.tenantId,
      propertyId: property.id,
      name,
      category: "SONSTIGES",
      mime: "application/pdf",
      size: pdf.length,
      storageKey,
    },
  });
  const msg = await prisma.emailMessage.create({
    data: {
      tenantId: user.tenantId,
      toAddress: renter.email,
      subject: `${title} · ${property.name}`,
      body: `Sehr geehrte/r ${`${renter.firstName} ${renter.lastName}`.trim()},\n\nanbei ${title.toLowerCase()} über ${money(total, "de", res.input.currency)}.\n\nMit freundlichen Grüßen\n${property.tenant.name}`,
      status: "ENTWURF",
      attachments: { create: [{ documentId: doc.id }] },
    },
  });
  await audit(user, "CREATE", "EmailMessage", msg.id, `${title} ${lease.unit.label}`);
  const notice = await queueEmails(user.tenantId, [msg.id], user);
  revalidatePath("/", "layout");
  return { ok: true, notice };
}
