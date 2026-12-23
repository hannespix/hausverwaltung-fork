import "server-only";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { date } from "@/lib/format";
import { reportPdf } from "@/server/report-pdf";

/** Protokoll einer Objektkontrolle. */
export async function inspectionPdf(tenantId: string, id: string, locale: string, df: string) {
  const i = await prisma.inspection.findFirst({ where: { id, tenantId }, include: { items: { orderBy: { position: "asc" } }, property: true } });
  if (!i) return null;
  const [t, tenant] = await Promise.all([getTranslations({ locale }), prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } })]);
  const pdf = await reportPdf({
    title: t("inspection.pdfTitle", { name: i.property.name }), author: tenant?.name ?? "", page: (n, of) => t("unitDossier.page", { n, of }),
    subtitle: [date(i.date, df), i.inspector, `${i.property.street}, ${i.property.zip} ${i.property.city}`].filter(Boolean).join(" · "),
    blocks: [
      { type: "table", head: [t("inspection.point"), t("inspection.result"), t("inspection.note")], widths: [62, 24, 84], rows: i.items.map((x) => [x.label ?? t(`inspection.item.${x.key}`), t(`inspection.rating.${x.rating}`), x.note ?? ""]) },
      ...(i.note ? [{ type: "text" as const, text: i.note }] : []),
    ],
  });
  return { pdf, filename: `objektkontrolle-${i.date.toISOString().slice(0, 10)}.pdf` };
}
