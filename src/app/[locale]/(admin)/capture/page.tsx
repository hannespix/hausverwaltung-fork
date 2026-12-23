import { getTranslations } from "next-intl/server";
import { requireWriter } from "@/lib/rbac";
import { byName } from "@/lib/utils";
import { prisma } from "@/lib/prisma";
import { aiReady } from "@/server/ai-read";
import { PageHead } from "@/components/page-head";
import { CaptureForm } from "@/components/capture-form";

// Telefon und Besprechung: diktieren oder tippen → Vorgang bzw. Notiz mit Aufgaben
export default async function CapturePage() {
  const user = await requireWriter();
  const t = await getTranslations("capture");
  const [ai, units, properties] = await Promise.all([
    aiReady(user.tenantId),
    prisma.unit.findMany({ where: { tenantId: user.tenantId }, select: { id: true, label: true, building: { select: { propertyId: true } } }, orderBy: { label: "asc" } }),
    prisma.property.findMany({ where: { tenantId: user.tenantId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  properties.sort(byName);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHead title={t("title")} subtitle={t("subtitle")} />
      <CaptureForm ai={ai} properties={properties} units={units.map((u) => ({ id: u.id, label: u.label, propertyId: u.building.propertyId }))} />
    </div>
  );
}
