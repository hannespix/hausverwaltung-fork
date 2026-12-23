import { getTenantCurrency } from "@/lib/tenant-currency";
import { getTranslations, getLocale } from "next-intl/server";
import { recurringComponentAmountAt } from "@/lib/rent-components";
import { requireStaff } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { Download, Plus, Wallet } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { money, date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { LazyDialog } from "@/components/lazy-dialog";
import { loadLeaseDialog, loadLeasePaymentDialog } from "@/server/actions/dialogs";
import { DataTable, DataBody, DataRow, SortHead } from "@/components/data-table";
import { unitSortKey } from "@/lib/data-table";
import { tablePage, type SearchParams } from "@/lib/table-page";
import { DeleteButton } from "@/components/delete-button";
import { deleteLease } from "@/server/actions/leases";

export default async function LeasesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  const t = await getTranslations();
  const locale = await getLocale();
  const currency = await getTenantCurrency(user.tenantId);
  const df = await getDateLocale(locale);

  const sp = await searchParams;

  const leases = await prisma.lease.findMany({
    where: { tenantId: user.tenantId },
    select: {
      id: true, startDate: true, endDate: true, rentCold: true, paymentReference: true,
      unit: { select: { label: true, building: { select: { property: { select: { id: true, name: true } } } } } },
      renters: { select: { person: { select: { firstName: true, lastName: true } } } },
      components: { select: { type: true, amount: true, effectiveDate: true, endDate: true } },
    },
    orderBy: { startDate: "desc" },
  });

  const now = new Date();
  const statusOf = (l: (typeof leases)[number]) => {
    if (l.startDate > now) return { key: "future", variant: "outline" as const };
    if (l.endDate && l.endDate < now) return { key: "ended", variant: "outline" as const };
    return { key: "active", variant: "secondary" as const };
  };
  const warm = (l: (typeof leases)[number]) =>
    Number(l.rentCold) + recurringComponentAmountAt(l.components, now);
  const unitLabelOf = (l: (typeof leases)[number]) => `${l.unit.building.property.name} · ${l.unit.label}`;
  const tenantsOf = (l: (typeof leases)[number]) => l.renters.map((r) => `${r.person.firstName} ${r.person.lastName}`.trim()).join(", ");

  // Suche, Filter, Sortierung und Blättern auf dem Server; nur die Zeilen der Seite gehen an den Browser
  const data = leases.map((l) => {
    const status = statusOf(l).key;
    return {
      sort: {
        unit: unitSortKey(l.unit.building.property.name, l.unit.label),
        tenant: l.renters.map((r) => `${r.person.lastName} ${r.person.firstName}`).join(", "),
        cold: Number(l.rentCold),
        warm: warm(l),
        start: l.startDate.getTime(),
        end: l.endDate ? l.endDate.getTime() : null,
        status: ["active", "future", "ended"].indexOf(status),
      },
      search: `${unitLabelOf(l)} ${tenantsOf(l)} ${l.paymentReference ?? ""}`,
      filter: { status, property: l.unit.building.property.id },
    };
  });
  const paged = tablePage(data, sp, { defaultSort: "start:desc", filterDefaults: { status: "active" } });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("leases.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("leases.subtitle")}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" render={<a href="/api/export/tenants" />}>
            <Download className="size-4" />
            {t("common.exportCsv")}
          </Button>
          <LazyDialog load={loadLeaseDialog} trigger={{ label: t("leases.new"), icon: <Plus className="size-4" />, text: true }} />
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          {leases.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">{t("leases.empty")}</p>
          ) : (
            <DataTable
              csvName={t("leases.title")}
              paged={{ visible: paged.visible, total: paged.total, page: paged.page, pages: paged.pages }}
              defaultSort="start:desc"
              filters={[
                {
                  col: "status",
                  label: t("leases.status"),
                  options: ["active", "future", "ended"].map((k) => ({ value: k, label: t(`leases.${k}`) })),
                  defaultValue: "active", // standardmäßig nur laufende Verträge

                },
                {
                  col: "property",
                  label: t("units.property"),
                  options: [...new Map(leases.map((l) => [l.unit.building.property.id, l.unit.building.property.name]))]
                    .map(([value, label]) => ({ value, label }))
                    .sort((a, b) => a.label.localeCompare(b.label, "de")),
                },
              ]}
            >
            <Table>
              <TableHeader>
                <TableRow>
                  <SortHead col="unit">{t("leases.unit")}</SortHead>
                  <SortHead col="tenant">{t("leases.tenant")}</SortHead>
                  <SortHead col="cold" firstDir="desc" className="text-right">{t("leases.coldRent")}</SortHead>
                  <SortHead col="warm" firstDir="desc" className="text-right">{t("leases.warmRent")}</SortHead>
                  <SortHead col="start" firstDir="desc">{t("leases.start")}</SortHead>
                  <SortHead col="end" firstDir="desc">{t("leases.end")}</SortHead>
                  <SortHead col="status">{t("leases.status")}</SortHead>
                  <SortHead className="w-24 text-right" csv={false}>{t("common.actions")}</SortHead>
                </TableRow>
              </TableHeader>
              <DataBody colSpan={8}>
                {paged.idx.map((i) => {
                  const l = leases[i];
                  const st = statusOf(l);
                  const unitLabel = unitLabelOf(l);
                  const tenants = tenantsOf(l);
                  return (
                    <DataRow key={l.id} sort={{}}>
                      <TableCell className="font-medium">
                        <Link href={`/leases/${l.id}`} className="hover:underline">
                          {unitLabel}
                        </Link>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {tenants || t("common.none")}
                      </TableCell>
                      <TableCell className="text-right">{money(Number(l.rentCold), locale, currency)}</TableCell>
                      <TableCell className="text-right">{money(warm(l), locale, currency)}</TableCell>
                      <TableCell>{date(l.startDate, df)}</TableCell>
                      <TableCell className={l.endDate ? "" : "text-muted-foreground"}>{l.endDate ? date(l.endDate, df) : t("leases.unlimited")}</TableCell>
                      <TableCell>
                        <Badge variant={st.variant}>{t(`leases.${st.key}`)}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <LazyDialog load={loadLeasePaymentDialog} id={l.id} trigger={{ label: t("leasePayment.record"), icon: <Wallet className="size-4" /> }} />
                          <LazyDialog load={loadLeaseDialog} id={l.id} />
                          <DeleteButton action={deleteLease} id={l.id} />
                        </div>
                      </TableCell>
                    </DataRow>
                  );
                })}
              </DataBody>
            </Table>
            </DataTable>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
