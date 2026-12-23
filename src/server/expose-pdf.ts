import "server-only";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { date, money } from "@/lib/format";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { energyLine, featureLines } from "@/lib/listing";
import { readFile } from "@/lib/storage";
import { loadUnitDossier } from "@/server/unit-dossier";
import { reportPdf, type ReportBlock } from "@/server/report-pdf";

/** Exposé einer Wohnung: Bilder, Eckdaten, Miete, Ausstattung, Pflichtangaben zur Energie. */
export async function exposePdf(tenantId: string, unitId: string, locale: string, df: string) {
  const d = await loadUnitDossier(tenantId, unitId);
  if (!d) return null;
  const [t, currency, tenant, photos] = await Promise.all([
    getTranslations({ locale }), getTenantCurrency(tenantId),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    // nur für das Inserat freigegebene Bilder und der Grundriss
    prisma.document.findMany({ where: { tenantId, unitId, mime: { in: ["image/jpeg", "image/png"] }, OR: [{ forListing: true }, { coverPhoto: true }, { category: "GRUNDRISS" }] }, orderBy: [{ coverPhoto: "desc" }, { category: "asc" }, { createdAt: "asc" }], take: 8, select: { storageKey: true } }),
  ]);
  const l = d.listing;
  const m = (x: number) => money(x, locale, currency, true);
  const images = (await Promise.all(photos.map((p) => readFile(p.storageKey).catch(() => null)))).filter((b) => b != null);
  const warm = l.rentCold != null && l.prepayment != null ? l.rentCold + l.prepayment : null;
  const energy = energyLine(l.features, l.buildYear, t);
  const pairs: [string, string][] = [
    [t("unitDossier.area"), `${l.area.toLocaleString(locale)} m²`],
    ...(l.rooms != null ? ([[t("unitDossier.rooms"), l.rooms.toLocaleString(locale)]] as [string, string][]) : []),
    ...(l.buildYear ? ([[t("unitListing.buildYear"), String(l.buildYear)]] as [string, string][]) : []),
    ...(l.rentCold != null ? ([[t("unitListing.rentCold"), m(l.rentCold)]] as [string, string][]) : []),
    ...(l.prepayment != null ? ([[t("expose.prepayment"), m(l.prepayment)]] as [string, string][]) : []),
    ...(warm != null ? ([[t("expose.warm"), m(warm)]] as [string, string][]) : []),
    [t("expose.from"), l.availableFrom ? date(l.availableFrom, df) : t("expose.byArrangement")],
  ];
  const features = featureLines(l.features, t);
  const blocks: ReportBlock[] = [
    ...(images[0] ? [{ type: "image" as const, data: images[0], height: 95 }] : []),
    { type: "heading", text: t("expose.facts") }, { type: "pairs", rows: pairs },
    ...(features.length ? [{ type: "heading" as const, text: t("expose.features") }, { type: "bullets" as const, items: features }] : []),
    { type: "heading", text: t("expose.energy") }, { type: "text", text: energy ?? t("expose.energyMissing") },
    ...images.slice(1).map((data) => ({ type: "image" as const, data, height: 85 })),
  ];
  const title = l.rooms != null ? t("unitListing.headlineRooms", { rooms: l.rooms.toLocaleString(locale), area: l.area.toLocaleString(locale), city: l.city }) : t("unitListing.headline", { area: l.area.toLocaleString(locale), city: l.city });
  return { pdf: await reportPdf({ title, subtitle: `${l.street}, ${l.zip} ${l.city}`, author: tenant?.name ?? "", blocks, page: (n, of) => t("unitDossier.page", { n, of }) }), filename: `expose-${l.unitLabel.normalize("NFKD").replace(/[^\w]+/g, "-").toLowerCase()}.pdf` };
}
