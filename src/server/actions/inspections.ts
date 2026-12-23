"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { inspectionTemplate, RATINGS } from "@/lib/inspection";
import type { ActionState } from "@/lib/schemas";
import type { SaveCaptureState } from "@/server/actions/capture";
import { dayOrTime, orNull, str } from "@/server/intake";

export async function createInspection(_p: SaveCaptureState, fd: FormData): Promise<SaveCaptureState> {
  const user = await requireWriter();
  const p = await prisma.property.findFirst({ where: { id: str(fd, "propertyId"), tenantId: user.tenantId }, select: { id: true, name: true, features: true, components: { where: { kind: "AUFZUG" }, select: { id: true } }, costEntries: { where: { type: "AUFZUG" }, take: 1, select: { id: true } } } });
  const date = dayOrTime(str(fd, "date"));
  if (!p || !date) return { error: "Bitte Objekt und Datum wählen" };
  const hasElevator = (p.features as Record<string, unknown> | null)?.elevator === true || p.components.length + p.costEntries.length > 0;
  const i = await prisma.inspection.create({ data: { tenantId: user.tenantId, propertyId: p.id, date, inspector: orNull(str(fd, "inspector", 120)), items: { create: inspectionTemplate({ hasElevator }).map((key, position) => ({ key, position })) } } });
  await audit(user, "CREATE", "Inspection", i.id, p.name);
  revalidatePath("/", "layout");
  return { href: `/inspections/${i.id}` };
}

/** Alle Punkte speichern; „finish“ schließt ab und legt für jeden Mangel einen Vorgang an. */
export async function saveInspection(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const ins = await prisma.inspection.findFirst({ where: { id: str(fd, "id"), tenantId, status: "OFFEN" }, include: { items: true, property: { select: { name: true } } } });
  if (!ins) return { error: "Kontrolle nicht gefunden oder schon abgeschlossen" };
  const items = ins.items.map((i) => {
    const rating = RATINGS.find((r) => r === fd.get(`rating-${i.id}`)) ?? i.rating;
    return { ...i, rating, note: orNull(str(fd, `note-${i.id}`, 2000)) };
  });
  const own = str(fd, "newLabel", 200);
  const finish = fd.get("finish") === "1";
  const open = items.filter((i) => i.rating === "OFFEN").length + (own ? 1 : 0);
  if (finish && open) {
    await store();
    return { error: `${open} Punkte sind noch offen. Die Eingaben sind gespeichert.` };
  }
  await store();
  if (finish) {
    const t = await getTranslations({ locale: "de" });
    const { count } = await prisma.inspection.updateMany({ where: { id: ins.id, status: "OFFEN" }, data: { status: "ABGESCHLOSSEN" } });
    for (const i of count ? items.filter((x) => (x.rating === "MANGEL" || x.rating === "GEFAHR") && !x.ticketId) : []) {
      const label = i.label ?? t(`inspection.item.${i.key}`);
      const tk = await prisma.ticket.create({ data: { tenantId, propertyId: ins.propertyId, title: `${label}: ${(i.note ?? t(`inspection.rating.${i.rating}`)).split("\n")[0].slice(0, 100)}`, description: `Aus der Objektkontrolle ${ins.property.name}${i.note ? `\n\n${i.note}` : ""}`, category: "SCHADEN", priority: i.rating === "GEFAHR" ? "HOCH" : "MITTEL" } });
      await prisma.inspectionItem.update({ where: { id: i.id }, data: { ticketId: tk.id } });
    }
    await audit(user, "UPDATE", "Inspection", ins.id, "abgeschlossen");
  }
  revalidatePath("/", "layout");
  return { ok: true };

  async function store() {
    await prisma.$transaction([
      ...items.map((i) => prisma.inspectionItem.update({ where: { id: i.id }, data: { rating: i.rating, note: i.note } })),
      prisma.inspection.update({ where: { id: ins!.id }, data: { note: orNull(str(fd, "note", 4000)) } }),
      ...(own ? [prisma.inspectionItem.create({ data: { inspectionId: ins!.id, label: own, position: ins!.items.length } })] : []),
    ]);
  }
}

export async function deleteInspection(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const r = await prisma.inspection.deleteMany({ where: { id: str(fd, "id"), tenantId: user.tenantId } });
  if (r.count) await audit(user, "DELETE", "Inspection", str(fd, "id"));
  revalidatePath("/", "layout");
}
