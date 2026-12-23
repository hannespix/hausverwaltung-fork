"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/rbac";
import { notifyManagers } from "@/lib/notify";
import type { ActionState } from "@/lib/schemas";
import { checkPhotos, photoType } from "@/lib/photo-upload";
import { deleteFile, saveFile } from "@/lib/storage";

const issueSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().trim().optional().transform((v) => (v ? v : undefined)),
  leaseId: z.string().optional().transform((v) => v || undefined), // betroffene Wohnung bei mehreren Verträgen
});

// Schadensmeldung durch Portal-Nutzer (Mieter), auf Wunsch mit Fotos. Verknüpft mit eigener Einheit.
export async function reportIssue(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const r = issueSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Ungültige Eingabe" };

  const dbUser = await prisma.user.findUnique({ where: { id: user.id }, select: { personId: true } });
  if (!dbUser?.personId) return { error: "Kein Personenbezug" };

  // Einheit über Mietvertrag der Person ermitteln; eine gewählte Wohnung muss zu einem eigenen Vertrag gehören
  const renter = await prisma.renter.findFirst({
    where: { tenantId: user.tenantId, personId: dbUser.personId, ...(r.data.leaseId ? { leaseId: r.data.leaseId } : {}) },
    include: { lease: { include: { unit: { include: { building: true } } } } },
    orderBy: { lease: { startDate: "desc" } },
  });

  if (r.data.leaseId && !renter) return { error: "Wohnung nicht gefunden" };

  // Fotos vollständig prüfen, bevor etwas gespeichert wird
  const files = fd.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  const problem = checkPhotos(files);
  if (problem) return { error: problem };
  const photos: { data: Buffer; mime: string; ext: string }[] = [];
  for (const f of files) {
    const data = Buffer.from(await f.arrayBuffer());
    const type = photoType(data);
    if (!type) return { error: `„${f.name}“ ist kein Foto (erlaubt: JPG, PNG, WebP, HEIC)` };
    photos.push({ data, ...type });
  }

  const unitId = renter?.lease.unitId ?? null;
  const propertyId = renter?.lease.unit.building.propertyId ?? null;
  const personId = dbUser.personId;
  const stored: string[] = [];
  let ticketId: string;
  try {
    for (const p of photos) stored.push(await saveFile(p.data, `foto${p.ext}`));
    const ticket = await prisma.ticket.create({
    data: {
      tenantId: user.tenantId,
      title: r.data.title,
      description: r.data.description,
      category: "STOERUNG",
      status: "OFFEN",
      priority: "MITTEL",
      reporterId: user.id,
      unitId,
      propertyId,
      // personId: der Melder sieht seine Fotos im Portal, sonst niemand außer der Verwaltung
      documents: {
        create: photos.map((p, i) => ({
          tenantId: user.tenantId, propertyId, unitId, personId, name: `Foto ${i + 1}: ${r.data.title}`.slice(0, 120) + p.ext,
          category: "FOTO" as const, mime: p.mime, size: p.data.length, storageKey: stored[i],
        })),
      },
    },
    });
    ticketId = ticket.id;
  } catch (e) {
    await Promise.all(stored.map((k) => deleteFile(k).catch(() => {}))); // keine verwaisten Dateien
    throw e;
  }

  // Verwalter benachrichtigen — sonst bleibt die Meldung unbemerkt.
  const where = renter ? `${renter.lease.unit.building.name} · ${renter.lease.unit.label}` : "";
  await notifyManagers(user.tenantId, {
    title: `Neue Schadensmeldung: ${r.data.title}`,
    body: [where, user.name, photos.length ? `${photos.length} ${photos.length === 1 ? "Foto" : "Fotos"}` : ""].filter(Boolean).join(" — "),
    link: `/tickets/${ticketId}`,
  }, "ISSUE_REPORTED");

  revalidatePath("/", "layout");
  return { ok: true };
}
