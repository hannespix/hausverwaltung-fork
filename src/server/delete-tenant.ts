import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { deleteDocumentStorage } from "@/lib/document-file";
import { deleteFile } from "@/lib/storage";

const MODELS = Prisma.dmmf.datamodel.models.filter((m) => m.name !== "Tenant" && m.fields.some((f) => f.name === "tenantId"));

/**
 * Mandant mit allem löschen, was ihm gehört. Die meisten Tabellen haben nur eine tenantId ohne Fremdschlüssel; ohne diesen
 * Schritt blieben Vorgänge, Dokumente und E-Mails mit Personendaten zurück. Dateien erst nach der Transaktion.
 */
export async function deleteTenantData(id: string) {
  const [tenant, docs, attachments] = await Promise.all([
    prisma.tenant.findUnique({ where: { id }, select: { logoKey: true } }),
    prisma.document.findMany({ where: { tenantId: id }, select: { storageKey: true } }),
    prisma.inboundEmailAttachment.findMany({ where: { inboundEmail: { tenantId: id } }, select: { storageKey: true } }),
  ]);
  if (!tenant) return;
  await prisma.$transaction(async (tx) => {
    await tx.tenant.delete({ where: { id } });
    for (const m of MODELS) {
      const model = (tx as unknown as Record<string, { deleteMany(a: { where: { tenantId: string } }): Promise<unknown> }>)[m.name[0].toLowerCase() + m.name.slice(1)];
      await model.deleteMany({ where: { tenantId: id } });
    }
  }, { timeout: 120_000 });
  for (const key of new Set([...docs, ...attachments].map((d) => d.storageKey))) await deleteDocumentStorage(key).catch(() => {});
  if (tenant.logoKey) await deleteFile(tenant.logoKey).catch(() => {});
}
