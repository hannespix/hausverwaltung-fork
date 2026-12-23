import "server-only";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { date, money } from "@/lib/format";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { deleteFile, saveFile } from "@/lib/storage";
import { notifyManagers } from "@/lib/notify";
import { lastPeriod, type Period } from "@/lib/report-period";
import { loadEa } from "@/server/ea";
import { planOf } from "@/server/insights";
import { reportPdf, type ReportBlock } from "@/server/report-pdf";

// Eigentümerbericht je Objekt und Zeitraum: Einnahmen, Ausgaben, Belegung, Rückstände, Vorgänge, Ausblick.
// Geht an Außenstehende, deshalb Mieter nur mit Einheit, nicht mit Namen.

export async function loadOwnerReport(tenantId: string, propertyId: string, period: Period, locale: string) {
  const t = await getTranslations({ locale });
  const before = new Date(+period.to + 86_400_000);
  const property = await prisma.property.findFirst({
    where: { id: propertyId, tenantId },
    include: {
      components: true, costEntries: { where: { type: "AUFZUG" }, select: { type: true }, take: 1 },
      buildings: { select: { units: { select: { id: true, label: true, area: true, excludeFromOccupancy: true, leases: { select: { startDate: true, endDate: true } } } } } },
      tickets: { where: { createdAt: { lt: before } }, select: { title: true, status: true, createdAt: true, unit: { select: { label: true } }, updates: { where: { status: "ERLEDIGT" }, select: { createdAt: true }, orderBy: { createdAt: "desc" }, take: 1 } }, orderBy: { createdAt: "desc" } },
    },
  });
  if (!property) return null;
  const labels = { type: (k: string) => t(`costType.${k}`), income: (k: string) => t(`ea.kind.${k}`) };
  const [ea, charges] = await Promise.all([
    loadEa(tenantId, propertyId, period.from.getUTCFullYear(), labels),
    prisma.charge.findMany({
      where: { tenantId, dueDate: { lt: before }, type: { not: "KAUTION" }, OR: [{ lease: { unit: { building: { propertyId } } } }, { areaAllocation: { propertyId } }] },
      select: { dueDate: true, amount: true, payments: { where: { date: { lt: before } }, select: { amount: true } } },
    }),
  ]);
  const rows = ea.rows.filter((r) => r.date >= period.from && r.date < before);
  const group = (kind: "IN" | "OUT") => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.kind === kind) m.set(r.groupLabel, (m.get(r.groupLabel) ?? 0) + r.amount);
    return [...m].map(([label, amount]) => ({ label, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount);
  };
  const sum = (l: { amount: number }[]) => Math.round(l.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  const units = property.buildings.flatMap((b) => b.units).filter((u) => !u.excludeFromOccupancy);
  const let_ = (at: Date) => units.filter((u) => u.leases.some((l) => l.startDate <= at && (!l.endDate || l.endDate >= at)));
  const occupied = let_(period.to);
  const inPeriod = (d: Date | null | undefined) => !!d && d >= period.from && d < before;
  const arrears = charges.map((c) => Number(c.amount) - c.payments.reduce((s, p) => s + Number(p.amount), 0)).filter((x) => x > 0.005).reduce((s, x) => s + x, 0);
  const incomes = group("IN"), costs = group("OUT");
  return {
    property: { id: property.id, name: property.name, address: `${property.street}, ${property.zip} ${property.city}`, landlordId: property.landlordId },
    incomes, costs, income: sum(incomes), cost: sum(costs), result: Math.round((sum(incomes) - sum(costs)) * 100) / 100,
    due: Math.round(charges.filter((c) => c.dueDate >= period.from).reduce((s, c) => s + Number(c.amount), 0) * 100) / 100, arrears: Math.round(arrears * 100) / 100,
    units: units.length, occupied: occupied.length, vacant: units.filter((u) => !occupied.includes(u)).map((u) => u.label),
    moves: units.flatMap((u) => u.leases.flatMap((l) => [...(inPeriod(l.startDate) ? [{ unit: u.label, date: l.startDate, kind: "in" as const }] : []), ...(inPeriod(l.endDate) ? [{ unit: u.label, date: l.endDate!, kind: "out" as const }] : [])])).sort((a, b) => +a.date - +b.date),
    tickets: property.tickets.map((x) => ({ title: x.title, unit: x.unit?.label ?? "", created: x.createdAt, status: x.status, closed: x.updates[0]?.createdAt ?? null })).filter((x) => x.status !== "ERLEDIGT" || inPeriod(x.created) || inPeriod(x.closed)),
    plan: planOf(property, period.to).parts.filter((p) => p.due != null && p.due <= period.to.getUTCFullYear() + 3),
  };
}

export async function ownerReportPdf(tenantId: string, propertyId: string, period: Period, locale: string, df: string) {
  const r = await loadOwnerReport(tenantId, propertyId, period, locale);
  if (!r) return null;
  const [t, currency, tenant] = await Promise.all([getTranslations({ locale }), getTenantCurrency(tenantId), prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } })]);
  const m = (n: number) => money(n, locale, currency, true);
  const table = (l: { label: string; amount: number }[], total: number): ReportBlock =>
    ({ type: "table", head: [t("ownerReport.position"), t("ownerReport.amount")], rows: [...l.map((x) => [x.label, m(x.amount)]), [t("ownerReport.sum"), m(total)]], widths: [125, 45], right: [1] });
  const none = (): ReportBlock => ({ type: "text", text: t("ownerReport.none") });
  const h = (k: string): ReportBlock => ({ type: "heading", text: t(`ownerReport.${k}`) });
  const blocks: ReportBlock[] = [
    { type: "figures", items: [{ label: t("ownerReport.income"), value: m(r.income) }, { label: t("ownerReport.costs"), value: m(r.cost) }, { label: t("ownerReport.result"), value: m(r.result) }, { label: t("ownerReport.occupancy"), value: `${r.occupied} / ${r.units}` }] },
    { type: "text", text: t(r.arrears > 0 ? "ownerReport.summaryArrears" : "ownerReport.summary", { due: m(r.due), arrears: m(r.arrears) }) },
    h("income"), r.incomes.length ? table(r.incomes, r.income) : none(),
    h("costs"), r.costs.length ? table(r.costs, r.cost) : none(),
    // nur im Quartalsbericht, sonst fehlt nichts
    ...(period.key.includes("Q") && !period.key.endsWith("Q4") ? [{ type: "text" as const, text: t("ownerReport.costNote") }] : []),
    h("letting"), { type: "text", text: r.vacant.length ? t("ownerReport.vacant", { units: r.vacant.slice(0, 15).join(", ") + (r.vacant.length > 15 ? " …" : "") }) : t("ownerReport.fullyLet") },
    ...(r.moves.length ? [{ type: "bullets" as const, items: r.moves.slice(0, 30).map((x) => t(`ownerReport.move_${x.kind}`, { unit: x.unit, date: date(x.date, df) })) }] : []),
    h("tickets"),
    r.tickets.length ? { type: "table", head: [t("ownerReport.ticket"), t("ownerReport.unit"), t("ownerReport.reported"), t("ownerReport.status")], rows: r.tickets.slice(0, 40).map((x) => [x.title, x.unit, date(x.created, df), t(`ticketStatus.${x.status}`)]), widths: [84, 34, 26, 26] } : none(),
    ...(r.plan.length ? [h("outlook"), { type: "bullets" as const, items: r.plan.map((p) => t("ownerReport.component", { name: t(`plan.kind.${p.kind}`), year: p.due!, cost: m(p.cost) })) }, { type: "text" as const, text: t("ownerReport.outlookNote") }] : []),
  ];
  const pdf = await reportPdf({ title: t("ownerReport.title", { name: r.property.name }), subtitle: `${date(period.from, df)} – ${date(period.to, df)} · ${r.property.address}`, author: tenant?.name ?? "", blocks, page: (n, of) => t("unitDossier.page", { n, of }) });
  return { pdf, report: r };
}

/** Bericht erzeugen und als Dokument ablegen; ein vorhandener für denselben Zeitraum wird ersetzt. */
export async function createOwnerReport(tenantId: string, propertyId: string, period: Period, locale: string, df: string) {
  const r = await ownerReportPdf(tenantId, propertyId, period, locale, df);
  if (!r) return null;
  const t = await getTranslations({ locale });
  const storageKey = await saveFile(r.pdf, "bericht.pdf");
  const key = { propertyId, periodFrom: period.from, periodTo: period.to };
  const old = await prisma.ownerReport.findUnique({ where: { propertyId_periodFrom_periodTo: key }, select: { document: { select: { id: true, storageKey: true } } } });
  const data = { tenantId, propertyId, name: `${t("ownerReport.file", { name: r.report.property.name, period: period.key })}.pdf`, category: "ABRECHNUNG" as const, mime: "application/pdf", size: r.pdf.length, storageKey, content: null, contentAt: null };
  const doc = old?.document ? await prisma.document.update({ where: { id: old.document.id }, data }) : await prisma.document.create({ data });
  if (old?.document) await deleteFile(old.document.storageKey).catch(() => {});
  return prisma.ownerReport.upsert({ where: { propertyId_periodFrom_periodTo: key }, create: { tenantId, ...key, documentId: doc.id }, update: { documentId: doc.id, createdAt: new Date() } });
}

/** Turnusberichte (Hintergrundjob): fehlende Berichte des letzten abgelaufenen Zeitraums erstellen. Versendet wird nichts. */
export async function createDueOwnerReports(now = new Date()): Promise<number> {
  const props = await prisma.property.findMany({ where: { ownerReportCycle: { not: "NONE" } }, select: { id: true, name: true, tenantId: true, ownerReportCycle: true } });
  const made = new Map<string, string[]>();
  for (const p of props) {
    const period = lastPeriod(p.ownerReportCycle, now)!;
    // drei Tage Luft, damit die letzten Buchungen des Zeitraums da sind
    if (+now < +period.to + 4 * 86_400_000) continue;
    if (await prisma.ownerReport.findUnique({ where: { propertyId_periodFrom_periodTo: { propertyId: p.id, periodFrom: period.from, periodTo: period.to } }, select: { id: true } })) continue;
    try {
      if (await createOwnerReport(p.tenantId, p.id, period, "de", "de")) made.set(p.tenantId, [...(made.get(p.tenantId) ?? []), `${p.name} (${period.key})`]);
    } catch (e) {
      console.warn(`[bericht] ${p.id}:`, e instanceof Error ? e.message : e);
    }
  }
  for (const [tenantId, names] of made) await notifyManagers(tenantId, { title: names.length === 1 ? "Eigentümerbericht erstellt" : `${names.length} Eigentümerberichte erstellt`, body: names.join("\n"), link: "/owner-reports" });
  return [...made.values()].flat().length;
}
