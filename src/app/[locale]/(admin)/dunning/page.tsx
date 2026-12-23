import { getTenantCurrency } from "@/lib/tenant-currency";
import { getTranslations, getLocale } from "next-intl/server";
import { requireStaff } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { date, money } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { unitSortKey } from "@/lib/data-table";
import { tablePage, type SearchParams } from "@/lib/table-page";
import { planDunning } from "@/lib/dunning-run";
import { debtByProperty, overdueItems, type DebtorItem } from "@/server/open-items";
import { configuredProviders } from "@/server/letters";
import { loadLeasePaymentDialog } from "@/server/actions/dialogs";
import { Wallet } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { LazyDialog } from "@/components/lazy-dialog";
import { DebtorCheckbox, DunningSelection } from "@/components/dunning-run";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableCell, TableFooter, TableHeader, TableRow } from "@/components/ui/table";
import { DataTable, DataBody, DataRow, SortHead } from "@/components/data-table";

const DAY = 86_400_000;

export default async function DunningPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams & { minDays?: string }>;
}) {
  const sp = await searchParams;
  const user = await requireStaff();
  const t = await getTranslations();
  const locale = await getLocale();
  const currency = await getTenantCurrency(user.tenantId);
  const minDays = Math.max(0, Number(sp.minDays) || 0);
  const now = new Date();

  const df = await getDateLocale(locale);
  const [rows, overdue, providers] = await Promise.all([
    debtByProperty(user.tenantId, minDays, now),
    overdueItems(user.tenantId, { minDays, now }),
    configuredProviders(user.tenantId),
  ]);
  const totalSchuld = rows.reduce((a, r) => a + Math.round(r.debt * 100), 0) / 100;
  const totalOp = rows.reduce((a, r) => a + r.items, 0);

  // Schuldnerliste: überfällige Posten je Vertrag
  const byLease = new Map<string, DebtorItem[]>();
  for (const i of overdue) byLease.set(i.leaseId, [...(byLease.get(i.leaseId) ?? []), i]);
  const leases = await prisma.lease.findMany({
    where: { tenantId: user.tenantId, id: { in: [...byLease.keys()] } },
    select: {
      id: true,
      unit: { select: { label: true, building: { select: { property: { select: { id: true, name: true } } } } } },
      renters: { select: { person: { select: { id: true, firstName: true, lastName: true } } } },
    },
  });
  const debtors = leases.map((l) => {
    const items = byLease.get(l.id) ?? [];
    return {
      l,
      count: items.length,
      cents: items.reduce((s, i) => s + Math.round(i.open * 100), 0),
      since: items[0].dueDate, // älteste zuerst
      days: Math.floor((now.getTime() - items[0].dueDate.getTime()) / DAY),
      level: items.reduce((m, i) => Math.max(m, i.level), 0),
      last: items.reduce<Date | null>((m, i) => (i.lastDunning && (!m || i.lastDunning > m) ? i.lastDunning : m), null),
      plan: planDunning(items, now),
      names: l.renters.map((r) => `${r.person.firstName} ${r.person.lastName}`.trim()).join(", "),
    };
  });
  const paged = tablePage(
    debtors.map((d) => ({
      sort: {
        tenant: d.l.renters.map((r) => `${r.person.lastName} ${r.person.firstName}`).join(", "),
        unit: unitSortKey(d.l.unit.building.property.name, d.l.unit.label),
        open: d.cents,
        since: d.since.getTime(),
        level: d.level,
      },
      search: `${d.names} ${d.l.unit.building.property.name} ${d.l.unit.label}`,
      filter: { property: d.l.unit.building.property.id, level: String(d.level), state: d.plan.items.length > 0 ? "ready" : "wait" },
    })),
    sp,
    { defaultSort: "open:desc" },
  );
  const matches = paged.matches.map((i) => debtors[i]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("dunning.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("dunning.subtitle")}</p>
      </div>

      <form className="flex items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="minDays" className="text-xs text-muted-foreground">{t("dunning.minDays")}</label>
          <input
            id="minDays"
            name="minDays"
            min={0}
            type="number"
            defaultValue={minDays}
            className="flex h-9 w-32 rounded-lg border border-input bg-transparent px-3 text-sm dark:bg-input/30"
          />
        </div>
        <Button type="submit" size="sm" variant="outline">{t("common.search")}</Button>
      </form>

      {/* Schuldner: auswählen und gemeinsam mahnen */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("dunningRun.title")}</CardTitle>
          <p className="text-xs text-muted-foreground">{t("dunningRun.subtitle")}</p>
        </CardHeader>
        <CardContent className="p-0">
          {debtors.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">{t("dunningRun.empty")}</p>
          ) : (
            <DunningSelection
              ready={matches.filter((d) => d.plan.items.length > 0).map((d) => d.l.id)}
              all={debtors.map((d) => ({ id: d.l.id, cents: d.cents }))}
              providers={providers}
              currency={currency}
            >
              <DataTable
                csvName={t("dunningRun.title")}
                defaultSort="open:desc"
                paged={{ visible: paged.visible, total: paged.total, page: paged.page, pages: paged.pages }}
                filters={[
                  {
                    col: "property",
                    label: t("dunning.property"),
                    options: [...new Map(debtors.map((d) => [d.l.unit.building.property.id, d.l.unit.building.property.name]))]
                      .map(([value, label]) => ({ value, label }))
                      .sort((a, b) => a.label.localeCompare(b.label, "de", { numeric: true })),
                  },
                  { col: "level", label: t("dunningRun.level"), options: ["0", "1", "2", "3"].map((l) => ({ value: l, label: l === "0" ? t("dunningRun.none") : t("dunningRun.levelN", { level: l }) })) },
                  { col: "state", label: t("dunningRun.stateFilter"), options: [{ value: "ready", label: t("dunningRun.ready") }] },
                ]}
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <SortHead col="tenant">{t("dunningRun.tenant")}</SortHead>
                      <SortHead col="unit">{t("dunningRun.unit")}</SortHead>
                      <SortHead col="open" firstDir="desc" className="text-right">{t("dunningRun.open")}</SortHead>
                      <SortHead col="since">{t("dunningRun.since")}</SortHead>
                      <SortHead col="level" firstDir="desc">{t("dunningRun.level")}</SortHead>
                      <SortHead>{t("dunningRun.next")}</SortHead>
                      <SortHead csv={false} className="w-16 text-right">{t("common.actions")}</SortHead>
                    </TableRow>
                  </TableHeader>
                  <DataBody colSpan={7}>
                    {paged.idx.map((i) => {
                      const d = debtors[i];
                      const ready = d.plan.items.length > 0;
                      return (
                        <DataRow key={d.l.id} sort={{}}>
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-3">
                              <DebtorCheckbox id={d.l.id} name={d.names || d.l.unit.label} disabled={!ready} />
                              <span className="whitespace-normal">
                                {d.l.renters.length === 0 && <span className="text-muted-foreground">{t("dunningRun.noTenant")}</span>}
                                {d.l.renters.map((r, n) => (
                                  <span key={r.person.id}>
                                    {n > 0 && ", "}
                                    <Link href={`/persons/${r.person.id}`} className="hover:underline">{`${r.person.firstName} ${r.person.lastName}`.trim()}</Link>
                                  </span>
                                ))}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Link href={`/leases/${d.l.id}`} className="hover:underline">
                              {d.l.unit.building.property.name} · {d.l.unit.label}
                            </Link>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            <span className="font-medium">{money(d.cents / 100, locale, currency)}</span>
                            <span className="block text-xs text-muted-foreground">{t("dunningRun.items", { count: d.count })}</span>
                          </TableCell>
                          <TableCell>
                            {date(d.since, df)}
                            <span className="block text-xs text-muted-foreground">{t("dunningRun.days", { count: d.days })}</span>
                          </TableCell>
                          <TableCell>
                            {d.level > 0 ? <Badge variant={d.level >= 3 ? "destructive" : "outline"}>{t("dunningRun.levelN", { level: d.level })}</Badge> : <span className="text-muted-foreground">{t("dunningRun.none")}</span>}
                            {d.last && <span className="block text-xs text-muted-foreground">{date(d.last, df)}</span>}
                          </TableCell>
                          <TableCell className={ready ? "" : "text-muted-foreground"}>
                            {ready ? t("dunningRun.ready") : d.plan.from ? t("dunningRun.from", { date: date(d.plan.from, df) }) : t("dunningRun.max")}
                          </TableCell>
                          <TableCell>
                            <div className="flex justify-end">
                              <LazyDialog load={loadLeasePaymentDialog} id={d.l.id} trigger={{ label: t("leasePayment.record"), icon: <Wallet className="size-4" /> }} />
                            </div>
                          </TableCell>
                        </DataRow>
                      );
                    })}
                  </DataBody>
                </Table>
              </DataTable>
            </DunningSelection>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("dunningRun.byProperty")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">{t("dunning.empty")}</p>
          ) : (
            <DataTable id="objekte" search={false} csvName={t("dunning.title")} defaultSort="debt:desc">
<Table>
              <TableHeader>
                <TableRow>
                  <SortHead col="name">{t("dunning.property")}</SortHead>
                  <SortHead col="debtors" firstDir="desc" className="text-right">{t("dunning.debtors")}</SortHead>
                  <SortHead col="open" firstDir="desc" className="text-right">{t("dunning.openItems")}</SortHead>
                  <SortHead col="dunned" firstDir="desc" className="text-right">{t("dunning.dunned")}</SortHead>
                  <SortHead col="notDunned" firstDir="desc" className="text-right">{t("dunning.notDunned")}</SortHead>
                  <SortHead col="delay" firstDir="desc" className="text-right">{t("dunning.maxDelay")}</SortHead>
                  <SortHead col="debt" firstDir="desc" className="text-right">{t("dunning.debt")}</SortHead>
                </TableRow>
              </TableHeader>
              <DataBody colSpan={7}>
                {rows.map((r) => (
                  <DataRow key={r.propertyId ?? "none"} sort={{ name: r.name, debtors: r.debtors, open: r.items, dunned: r.dunned, notDunned: r.items - r.dunned, delay: r.maxDelay, debt: r.debt }} search={r.name ?? ""}>
                    <TableCell className="font-medium">{r.name ?? t("common.none")}</TableCell>
                    <TableCell className="text-right">{r.debtors}</TableCell>
                    <TableCell className="text-right">{r.items}</TableCell>
                    <TableCell className="text-right">{r.dunned}</TableCell>
                    <TableCell className="text-right text-destructive">{r.items - r.dunned}</TableCell>
                    <TableCell className="text-right">{r.maxDelay}</TableCell>
                    <TableCell className="text-right font-medium">{money(r.debt, locale, currency)}</TableCell>
                  </DataRow>
                ))}
              </DataBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-semibold">{t("dunning.total")}</TableCell>
                  <TableCell />
                  <TableCell className="text-right font-semibold">{totalOp}</TableCell>
                  <TableCell colSpan={3} />
                  <TableCell className="text-right font-semibold">{money(totalSchuld, locale, currency)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
</DataTable>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
