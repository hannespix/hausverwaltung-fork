"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { parsePeriod } from "@/lib/report-period";
import { createOwnerReport } from "@/server/owner-report";
import { queueEmails } from "@/server/outbox";
import { str } from "@/server/intake";
import type { ActionState } from "@/lib/schemas";

export async function makeOwnerReport(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const period = parsePeriod(str(fd, "period"));
  if (!period) return { error: "Ungültiger Zeitraum" };
  const locale = await getLocale();
  const r = await createOwnerReport(user.tenantId, str(fd, "propertyId"), period, locale, await getDateLocale(locale));
  if (!r) return { error: "Objekt nicht gefunden" };
  await audit(user, "CREATE", "OwnerReport", r.id, period.key);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setReportCycle(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const cycle = (["NONE", "QUARTERLY", "YEARLY"] as const).find((c) => c === fd.get("cycle"));
  if (cycle) await prisma.property.updateMany({ where: { id: str(fd, "propertyId"), tenantId: user.tenantId }, data: { ownerReportCycle: cycle } });
  revalidatePath("/", "layout");
}

/** Bericht per E-Mail an die Eigentümer: Vermieter des Objekts, sonst die Eigentümer der Einheiten; je Empfänger eine Mail. */
export async function sendOwnerReport(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const person = { select: { firstName: true, lastName: true, email: true } } as const;
  const r = await prisma.ownerReport.findFirst({ where: { id: str(fd, "id"), tenantId, documentId: { not: null } }, include: { property: { select: { id: true, name: true, landlord: person } } } });
  if (!r) return { error: "Bericht nicht gefunden" };
  const people = r.property.landlord ? [r.property.landlord] : (await prisma.owner.findMany({ where: { tenantId, unit: { building: { propertyId: r.property.id } } }, select: { person } })).map((o) => o.person);
  const to = new Map(people.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p]));
  if (!to.size) return { error: "Zu diesem Objekt ist kein Eigentümer mit E-Mail-Adresse hinterlegt" };
  const [tenant, df] = await Promise.all([prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }), getDateLocale("de")]);
  const ids: string[] = [];
  for (const [email, p] of to) {
    const m = await prisma.emailMessage.create({
      data: {
        tenantId, toAddress: email, subject: `Bericht ${r.property.name}, ${date(r.periodFrom, df)} – ${date(r.periodTo, df)}`,
        body: `Guten Tag ${`${p.firstName} ${p.lastName}`.trim()},\n\nanbei der Bericht für ${r.property.name} vom ${date(r.periodFrom, df)} bis ${date(r.periodTo, df)}. Bei Fragen melden Sie sich gern.\n\nFreundliche Grüße\n${tenant?.name ?? ""}`,
        attachments: { create: { documentId: r.documentId! } },
      }, select: { id: true },
    });
    ids.push(m.id);
  }
  await audit(user, "UPDATE", "OwnerReport", r.id, `an ${to.size} Eigentümer`);
  const notice = await queueEmails(tenantId, ids, user);
  revalidatePath("/", "layout");
  return { ok: true, notice };
}
