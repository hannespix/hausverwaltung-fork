"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { contractSchema, noticeDates, readContractByRules, CLAUSES } from "@/lib/contract-reader";
import { readText } from "@/server/ai-read";
import type { SaveCaptureState } from "@/server/actions/capture";
import { documentText, orNull, storeUpload, str } from "@/server/intake";

export async function readContract(_p: SaveCaptureState & { warn?: string }, fd: FormData): Promise<SaveCaptureState & { warn?: string }> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const lease = str(fd, "leaseId") ? await prisma.lease.findFirst({ where: { id: str(fd, "leaseId"), tenantId }, select: { id: true, unitId: true, unit: { select: { building: { select: { propertyId: true } } } } } }) : null;
  const property = lease ? { id: lease.unit.building.propertyId } : str(fd, "propertyId") ? await prisma.property.findFirst({ where: { id: str(fd, "propertyId"), tenantId }, select: { id: true } }) : null;
  let doc = str(fd, "documentId") ? await prisma.document.findFirst({ where: { id: str(fd, "documentId"), tenantId }, select: { id: true, name: true } }) : null;
  let text = str(fd, "text", 200_000);
  const up = await storeUpload(tenantId, fd.get("file"), { category: "VERTRAG", propertyId: property?.id ?? null, leaseId: lease?.id ?? null, unitId: lease?.unitId ?? null });
  if (up && "error" in up) return { error: up.error };
  if (up) { doc = up; text = up.text; } else if (doc) text = await documentText(tenantId, doc.id);
  if (text.trim().length < 40) return { error: doc ? "In der Datei steckt kein lesbarer Text (Scan?). Sobald die Texterkennung unter Einstellungen aktiv ist und gelaufen ist, das Dokument hier erneut auswählen, oder den Text einfügen." : "Bitte eine Datei wählen oder den Vertragstext einfügen" };
  const now = new Date();
  const r = await readText(tenantId, {
    useAi: fd.get("useAi") === "on", text, schema: contractSchema, rules: () => readContractByRules(text),
    instruction: `Lies die Eckdaten des Vertrags. JSON: {"kind": MIETE|DIENSTLEISTUNG|VERSICHERUNG|SONSTIGES, "partner": Mieter bzw. Vertragspartner, "subject": Wohnung bzw. Leistung, "start", "end": Datum (end nur bei vereinbartem Ende), "rentCold", "prepayment": Betriebskostenvorauszahlung im Monat, "deposit", "yearlyAmount": Jahresbetrag, "noticeMonths": Kündigungsfrist in Monaten, "renewalMonths": stille Verlängerung in Monaten, "waiverMonths": Kündigungsverzicht in Monaten, "area", "persons", "indexed": Indexmiete vereinbart, "stepped": Staffelmiete vereinbart, "clauses": [{"kind": ${CLAUSES.join("|")}, "quote": wörtliches Zitat, höchstens 300 Zeichen}]}`,
  });
  // Zitate müssen im Vertrag stehen; was die KI umformuliert hat, fällt weg
  const flat = (s: string) => s.replace(/\s+/g, " ").replace(/^[…. ]+|[…. ]+$/g, "").toLowerCase();
  const data = r.source === "KI" ? { ...r.data, clauses: r.data.clauses.filter((c) => flat(text).includes(flat(c.quote))) } : r.data;
  const d = noticeDates(data, now);
  const c = await prisma.contractReading.create({
    data: { tenantId, title: str(fd, "title", 200) || doc?.name || [(await getTranslations("contract.kind"))(data.kind), data.partner].filter(Boolean).join(" "), kind: data.kind, documentId: doc?.id ?? null, leaseId: lease?.id ?? null, propertyId: property?.id ?? null, data: data as unknown as Prisma.InputJsonValue, source: r.source, endDate: d.end, noticeBy: d.noticeBy },
  });
  await audit(user, "CREATE", "ContractReading", c.id, c.title);
  revalidatePath("/", "layout");
  return { href: `/contracts/${c.id}`, warn: r.failed ? "ai" : undefined };
}

/** Zuordnung zu Mietverhältnis oder Objekt ändern. */
export async function linkContract(_p: { ok?: boolean; error?: string }, fd: FormData): Promise<{ ok?: boolean; error?: string }> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const lease = str(fd, "leaseId") ? await prisma.lease.findFirst({ where: { id: str(fd, "leaseId"), tenantId }, select: { id: true, unit: { select: { building: { select: { propertyId: true } } } } } }) : null;
  const property = lease ? { id: lease.unit.building.propertyId } : await prisma.property.findFirst({ where: { id: str(fd, "propertyId"), tenantId }, select: { id: true } });
  const r = await prisma.contractReading.updateMany({ where: { id: str(fd, "id"), tenantId }, data: { title: orNull(str(fd, "title", 200)) ?? undefined, leaseId: lease?.id ?? null, propertyId: property?.id ?? null } });
  if (!r.count) return { error: "Vertrag nicht gefunden" };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteContract(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const r = await prisma.contractReading.deleteMany({ where: { id: str(fd, "id"), tenantId: user.tenantId } });
  if (r.count) await audit(user, "DELETE", "ContractReading", str(fd, "id"));
  revalidatePath("/", "layout");
}
