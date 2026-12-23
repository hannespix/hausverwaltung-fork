import { getLocale, getTranslations } from "next-intl/server";
import { requireWriter } from "@/lib/rbac";
import { money } from "@/lib/format";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { loadPortfolio } from "@/server/insights";
import type { PortfolioRisk } from "@/lib/portfolio";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { DataBody, DataRow, DataTable, SortHead } from "@/components/data-table";
import { Figure, PageHead } from "@/components/page-head";

export default async function PortfolioPage() {
  const user = await requireWriter();
  const t = await getTranslations();
  const locale = await getLocale();
  const [{ rows, totals }, currency] = await Promise.all([loadPortfolio(user.tenantId), getTenantCurrency(user.tenantId)]);
  const m = (n: number) => money(n, locale, currency);
  const pct = (n: number | null) => (n == null ? "–" : `${(n * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`);
  const risk = (r: PortfolioRisk) => t(`portfolio.risk.${r.code}`, {
    empty: "empty" in r ? r.empty : 0, units: "units" in r ? r.units : 0, pct: "pct" in r ? r.pct : 0, tenant: "tenant" in r ? r.tenant : "", amount: "amount" in r ? m(Math.abs(r.amount)) : "",
    count: "count" in r ? r.count : 0, value: "value" in r ? r.value : 0, kinds: "kinds" in r ? r.kinds.map((k) => t(`plan.kind.${k}`)).join(", ") : "",
  });
  return (
    <div className="space-y-6">
      <PageHead title={t("portfolio.title")} subtitle={t("portfolio.subtitle")} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Figure label={t("portfolio.rentYear")} value={m(totals.rentYear)} />
        <Figure label={t("portfolio.surplus")} value={m(totals.surplus)} tone={totals.surplus < 0 ? "bad" : undefined} hint={t("portfolio.surplusHint")} />
        <Figure label={t("portfolio.netYield")} value={pct(totals.netYield)} hint={totals.priced < rows.length ? t("portfolio.priced", { count: totals.priced, of: rows.length }) : undefined} />
        <Figure label={t("portfolio.vacancy")} value={pct(totals.vacancy)} hint={t("portfolio.emptyUnits", { count: totals.empty, of: totals.units })} tone={totals.vacancy > 0.1 ? "warn" : undefined} />
        <Figure label={t("portfolio.arrears")} value={m(totals.arrears)} tone={totals.arrears > 0 ? "warn" : undefined} />
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("portfolio.empty")}</p> : (
        <Card>
          <CardContent className="p-0">
            <DataTable csvName={t("portfolio.title")} defaultSort="risk:desc" filters={[{ col: "risk", label: t("portfolio.riskLabel"), options: ["2", "1", "0"].map((k) => ({ value: k, label: t(`portfolio.level.${k}`) })) }]}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortHead col="name">{t("ticket.property")}</SortHead>
                    <SortHead col="risk" firstDir="desc">{t("portfolio.riskLabel")}</SortHead>
                    <SortHead col="rent" firstDir="desc" className="text-right">{t("portfolio.rentYear")}</SortHead>
                    <SortHead col="sqm" firstDir="desc" className="text-right">{t("portfolio.perSqm")}</SortHead>
                    <SortHead col="vacancy" firstDir="desc" className="text-right">{t("portfolio.vacancy")}</SortHead>
                    <SortHead col="surplus" className="text-right">{t("portfolio.surplus")}</SortHead>
                    <SortHead col="yield" firstDir="desc" className="text-right">{t("portfolio.netYield")}</SortHead>
                  </TableRow>
                </TableHeader>
                <DataBody colSpan={7}>
                  {rows.map((r) => (
                    <DataRow key={r.id} sort={{ name: r.name, risk: r.risk * 100 + r.risks.length, rent: r.rentYear, sqm: r.rentPerSqm, vacancy: r.vacancy, surplus: r.surplus, yield: r.netYield }} search={`${r.name} ${r.city}`} filter={{ risk: String(r.risk) }}>
                      <TableCell className="align-top"><Link href={`/properties/${r.id}`} className="font-medium hover:underline">{r.name}</Link><div className="text-xs text-muted-foreground">{r.city}</div></TableCell>
                      <TableCell className="max-w-md min-w-56 align-top whitespace-normal">
                        <Badge variant={r.risk === 2 ? "destructive" : r.risk ? "secondary" : "outline"}>{t(`portfolio.level.${r.risk}`)}</Badge>
                        {r.risks.length > 0 && <ul className="mt-1 text-xs text-muted-foreground">{r.risks.map((x) => <li key={x.code}>{risk(x)}</li>)}</ul>}
                      </TableCell>
                      <TableCell className="text-right align-top tabular-nums">{m(r.rentYear)}</TableCell>
                      <TableCell className="text-right align-top tabular-nums">{r.rentPerSqm == null ? "–" : m(r.rentPerSqm)}</TableCell>
                      <TableCell className="text-right align-top tabular-nums">{pct(r.vacancy)}</TableCell>
                      <TableCell className={`text-right align-top tabular-nums ${r.surplus < 0 ? "text-destructive" : ""}`}>{m(r.surplus)}</TableCell>
                      <TableCell className="text-right align-top tabular-nums">{pct(r.netYield)}</TableCell>
                    </DataRow>
                  ))}
                </DataBody>
              </Table>
            </DataTable>
          </CardContent>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">{t("portfolio.how")}</p>
    </div>
  );
}
