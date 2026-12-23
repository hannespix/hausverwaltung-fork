"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { slotTime } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { parseDecimal, type ActionState } from "@/lib/schemas";
import { parseInquiry } from "@/lib/applicants";
import { queueEmails } from "@/server/outbox";
import { dayOrTime, intIn, orNull, str } from "@/server/intake";

// Bewerbungen auf eine Wohnung. Bewertet werden nur sachliche Angaben (lib/applicants), entschieden wird von Menschen.

export async function saveApplicant(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const id = str(fd, "id");
  // Nachricht einfügen genügt: leere Felder werden daraus gelesen
  const message = str(fd, "message", 10_000);
  const read = parseInquiry(message);
  const lastName = str(fd, "lastName", 120) || read.lastName;
  if (!lastName) return { error: "Bitte einen Namen angeben" };
  const income = str(fd, "netIncome") ? parseDecimal(str(fd, "netIncome")) : read.netIncome;
  if (income != null && !(income >= 0 && income < 1e7)) return { error: "Ungültiges Einkommen" };
  const data = {
    firstName: str(fd, "firstName", 120) || read.firstName, lastName, email: orNull(str(fd, "email", 200) || read.email), phone: orNull(str(fd, "phone", 60) || read.phone),
    persons: intIn(fd, "persons", 1, 20) ?? read.persons, netIncome: income, moveIn: dayOrTime(str(fd, "moveIn") || read.moveIn),
    documentsOk: fd.get("documentsOk") === "on", message: orNull(message),
  };
  if (id) {
    const r = await prisma.applicant.updateMany({ where: { id, tenantId }, data });
    if (!r.count) return { error: "Bewerbung nicht gefunden" };
  } else {
    const unit = await prisma.unit.findFirst({ where: { id: str(fd, "unitId"), tenantId }, select: { id: true } });
    if (!unit) return { error: "Einheit nicht gefunden" };
    const mail = str(fd, "inboundEmailId");
    if (mail && !(await prisma.inboundEmail.findFirst({ where: { id: mail, tenantId, applicant: null }, select: { id: true } }))) return { error: "Aus dieser E-Mail gibt es schon eine Bewerbung" };
    const a = await prisma.applicant.create({ data: { ...data, tenantId, unitId: unit.id, inboundEmailId: orNull(mail) } });
    await audit(user, "CREATE", "Applicant", a.id);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

const texts = {
  EINGELADEN: (o: { name: string; where: string; when: string; from: string }) => [`Einladung zur Besichtigung: ${o.where}`, `Guten Tag ${o.name},\n\nvielen Dank für Ihr Interesse an der Wohnung ${o.where}. Wir laden Sie zur Besichtigung ein: ${o.when} Uhr.\n\nBitte geben Sie kurz Bescheid, ob Ihnen der Termin passt.\n\nFreundliche Grüße\n${o.from}`],
  ABSAGE: (o: { name: string; where: string; from: string }) => [`Ihre Anfrage: ${o.where}`, `Guten Tag ${o.name},\n\nvielen Dank für Ihr Interesse an der Wohnung ${o.where}. Die Wohnung ist inzwischen vergeben. Wir wünschen Ihnen viel Erfolg bei der weiteren Suche.\n\nFreundliche Grüße\n${o.from}`],
} as const;

async function mails(tenantId: string, ids: string[], kind: keyof typeof texts) {
  const [list, tenant, df] = await Promise.all([
    prisma.applicant.findMany({ where: { tenantId, id: { in: ids }, email: { not: null } }, include: { unit: { select: { label: true, building: { select: { property: { select: { street: true, city: true } } } } } } } }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }), getDateLocale("de"),
  ]);
  const out: string[] = [];
  for (const a of list) {
    const p = a.unit.building.property;
    const [subject, body] = texts[kind]({ name: `${a.firstName} ${a.lastName}`.trim(), where: `${p.street}, ${p.city} (${a.unit.label})`, when: a.viewingAt ? slotTime(a.viewingAt, df) : "", from: tenant?.name ?? "" });
    out.push((await prisma.emailMessage.create({ data: { tenantId, toAddress: a.email!, subject, body }, select: { id: true } })).id);
  }
  return out;
}

/** Zur Besichtigung einladen: Termin merken, Kalendereintrag, E-Mail über den Postausgang. */
export async function inviteApplicant(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const at = dayOrTime(str(fd, "viewingAt"));
  if (!at) return { error: "Bitte Datum und Uhrzeit angeben" };
  const a = await prisma.applicant.findFirst({ where: { id: str(fd, "id"), tenantId: user.tenantId }, include: { unit: { select: { label: true, building: { select: { property: { select: { id: true, street: true, city: true } } } } } } } });
  if (!a) return { error: "Bewerbung nicht gefunden" };
  const p = a.unit.building.property;
  const title = `Besichtigung ${a.unit.label}: ${a.firstName} ${a.lastName}`.trim();
  // Terminverschiebung ändert den vorhandenen Eintrag
  const old = a.viewingAt ? await prisma.appointment.findFirst({ where: { tenantId: user.tenantId, title, start: a.viewingAt }, select: { id: true } }) : null;
  const slot = { start: at, end: new Date(+at + 30 * 60_000) };
  if (old) await prisma.appointment.update({ where: { id: old.id }, data: slot });
  else await prisma.appointment.create({ data: { tenantId: user.tenantId, title, type: "BESICHTIGUNG", ...slot, location: `${p.street}, ${p.city}`, propertyId: p.id } });
  await prisma.applicant.update({ where: { id: a.id }, data: { viewingAt: at, status: "EINGELADEN" } });
  const ids = fd.get("send") === "on" ? await mails(user.tenantId, [a.id], "EINGELADEN") : [];
  revalidatePath("/", "layout");
  return { ok: true, notice: ids.length ? await queueEmails(user.tenantId, ids, user) : undefined };
}

/** Zusage: als Kontakt übernehmen, damit der Mietvertrag direkt angelegt werden kann. */
export async function acceptApplicant(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const a = await prisma.applicant.findFirst({ where: { id: str(fd, "id"), tenantId: user.tenantId } });
  if (!a) return;
  const same = a.personId ? { id: a.personId } : a.email ? await prisma.person.findFirst({ where: { tenantId: user.tenantId, email: { equals: a.email, mode: "insensitive" }, lastName: a.lastName }, select: { id: true } }) : null;
  const person = same ?? (await prisma.person.create({ data: { tenantId: user.tenantId, type: "INTERESSENT", firstName: a.firstName, lastName: a.lastName, email: a.email, phone: a.phone }, select: { id: true } }));
  await prisma.applicant.update({ where: { id: a.id }, data: { status: "ZUSAGE", personId: person.id } });
  await audit(user, "UPDATE", "Applicant", a.id, "Zusage");
  revalidatePath("/", "layout");
}

/** Absage an eine Bewerbung (id) oder an alle übrigen der Wohnung (unitId). */
export async function rejectApplicants(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const list = await prisma.applicant.findMany({
    where: { tenantId: user.tenantId, ...(str(fd, "id") ? { id: str(fd, "id") } : { unitId: str(fd, "unitId") || "-", status: { in: ["NEU", "EINGELADEN"] } }) }, select: { id: true },
  });
  if (!list.length) return { error: "Keine offene Bewerbung" };
  const ids = list.map((a) => a.id);
  await prisma.applicant.updateMany({ where: { id: { in: ids }, tenantId: user.tenantId }, data: { status: "ABSAGE" } });
  const m = fd.get("send") === "on" ? await mails(user.tenantId, ids, "ABSAGE") : [];
  await audit(user, "UPDATE", "Applicant", ids[0], `${ids.length} Absage(n)`);
  revalidatePath("/", "layout");
  return { ok: true, notice: m.length ? await queueEmails(user.tenantId, m, user) : undefined };
}

export async function deleteApplicant(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const r = await prisma.applicant.deleteMany({ where: { id: str(fd, "id"), tenantId: user.tenantId } });
  if (r.count) await audit(user, "DELETE", "Applicant", str(fd, "id"));
  revalidatePath("/", "layout");
}
/** Datenschutz: alle abgesagten Bewerbungen einer Wohnung löschen. */
export async function purgeApplicants(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const r = await prisma.applicant.deleteMany({ where: { unitId: str(fd, "id"), tenantId: user.tenantId, status: "ABSAGE" } });
  if (r.count) await audit(user, "DELETE", "Applicant", str(fd, "id"), `${r.count} abgesagte Bewerbungen gelöscht`);
  revalidatePath("/", "layout");
}
