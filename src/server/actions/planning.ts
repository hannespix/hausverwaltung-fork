"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { COMPONENTS } from "@/lib/maintenance-plan";
import { LAWS } from "@/lib/law-changes";
import { parseDecimal, type ActionState } from "@/lib/schemas";
import { intIn, orNull, str } from "@/server/intake";

/** Bauteil eines Objekts: Jahr, Lebensdauer, Kosten; alles leer = Angabe entfernen, dann gilt wieder die Schätzung. */
export async function saveComponent(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const kind = str(fd, "kind");
  const p = await prisma.property.findFirst({ where: { id: str(fd, "propertyId"), tenantId: user.tenantId }, select: { id: true, name: true } });
  if (!p || !COMPONENTS.some((c) => c.kind === kind)) return { error: "Nicht gefunden" };
  const year = intIn(fd, "year", 1800, new Date().getFullYear() + 1);
  if (str(fd, "year") && !year) return { error: "Ungültiges Jahr" };
  const cost = str(fd, "cost") ? parseDecimal(str(fd, "cost")) : null;
  if (cost != null && !(cost >= 0 && cost < 1e10)) return { error: "Ungültiger Betrag" };
  const data = { year, lifetimeYears: intIn(fd, "lifetimeYears", 1, 200), cost, note: orNull(str(fd, "note", 1000)) };
  if (Object.values(data).every((v) => v == null)) await prisma.buildingComponent.deleteMany({ where: { propertyId: p.id, kind } });
  else await prisma.buildingComponent.upsert({ where: { propertyId_kind: { propertyId: p.id, kind } }, create: { ...data, tenantId: user.tenantId, propertyId: p.id, kind }, update: data });
  await audit(user, "UPDATE", "BuildingComponent", p.id, `${p.name}: ${kind}`);
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Rechtsänderung je Objekt abhaken oder wieder öffnen. */
export async function toggleLaw(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const lawKey = str(fd, "lawKey");
  const p = await prisma.property.findFirst({ where: { id: str(fd, "propertyId"), tenantId: user.tenantId }, select: { id: true, name: true } });
  if (!p || !LAWS.some((l) => l.key === lawKey)) return;
  const { count } = await prisma.lawCheck.deleteMany({ where: { propertyId: p.id, lawKey } });
  if (!count) await prisma.lawCheck.create({ data: { tenantId: user.tenantId, propertyId: p.id, lawKey, doneBy: user.name ?? null } });
  await audit(user, "UPDATE", "LawCheck", p.id, `${lawKey}: ${count ? "wieder offen" : "erledigt"} · ${p.name}`);
  revalidatePath("/", "layout");
}
