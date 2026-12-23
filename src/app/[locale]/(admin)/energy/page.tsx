import { getLocale, getTranslations } from "next-intl/server";
import { requireStaff } from "@/lib/rbac";
import { money, date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { loadEnergy } from "@/server/insights";
import { byName } from "@/lib/utils";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Figure, PageHead } from "@/components/page-head";

export default async function EnergyPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const user = await requireStaff();
  const t = await getTranslations();
  const locale = await getLocale();
  const Y = new Date().getUTCFullYear();
  const q = Number((await searchParams).year);
  const year = q >= 2000 && q <= Y ? q : Y - 1;
  const [list, currency, df] = await Promise.all([loadEnergy(user.tenantId, year), getTenantCurrency(user.tenantId), getDateLocale(locale)]);
  const m = (n: number) => money(n, locale, currency);
  const n = (x: number) => Math.round(x).toLocaleString(locale);
  const sum = (f: (r: (typeof list)[number]["report"]) => number) => list.reduce((s, p) => s + f(p.report), 0);
  const saving = sum((r) => r.tips.reduce((s, x) => s + x.saving, 0));
  const known = list.filter((p) => p.report.kwh || p.report.cost || p.certificate.cls);
  const unknown = list.filter((p) => !known.includes(p));
  const sorted = [...known].sort((a, b) => b.report.perSqm - a.report.perSqm || b.report.cost - a.report.cost);
  return (
    <div className="space-y-6">
      <PageHead title={t("energy.title")} subtitle={t("energy.subtitle", { year })}>
        {[Y - 2, Y - 1, Y].map((y) => <Button key={y} size="sm" variant={y === year ? "default" : "outline"} render={<Link href={`/energy?year=${y}`} />}>{y}</Button>)}
      </PageHead>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label={t("energy.cost")} value={m(sum((r) => r.cost))} />
        <Figure label={t("energy.kwh")} value={`${n(sum((r) => r.kwh))} kWh`} />
        <Figure label={t("energy.co2")} value={`${(sum((r) => r.co2Kg) / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} t`} hint={t("energy.landlordShare", { amount: m(sum((r) => r.co2?.landlordAmount ?? 0)) })} />
        <Figure label={t("energy.saving")} value={saving ? t("plan.about", { amount: m(saving) }) : "–"} hint={t("energy.savingHint")} />
      </div>
      {list.length === 0 && <p className="text-sm text-muted-foreground">{t("plan.empty")}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {sorted.map((p) => (
          <Card key={p.id}>
            <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
              <div><CardTitle className="text-base"><Link href={`/properties/${p.id}`} className="hover:underline">{p.name}</Link></CardTitle><p className="text-sm text-muted-foreground">{t(`energy.source.${p.source}`)}</p></div>
              {p.report.class && <Badge variant={"FGH".includes(p.report.class) ? "destructive" : "secondary"} title={t("energy.classHint")}>{p.report.class}</Badge>}
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p>
                {p.report.kwh ? t("energy.line", { perSqm: n(p.report.perSqm), kwh: n(p.report.kwh) }) : t("energy.noData", { year })}
                {p.report.change != null && <span className={p.report.change > 10 ? "text-destructive" : ""}> · {t("energy.change", { pct: `${p.report.change > 0 ? "+" : ""}${p.report.change}` })}</span>}
                {p.report.cost > 0 && <> · {m(p.report.cost)}</>}
              </p>
              {p.report.co2 && <p>{t(p.report.co2.stage ? "energy.stage" : "energy.stageNone", { stage: p.report.co2.stage ?? 0, pct: p.report.co2.landlordPct, amount: m(p.report.co2.landlordAmount) })}</p>}
              {(p.certificate.cls || p.certificate.until) && <p className="text-muted-foreground">{t("energy.certificate", { cls: p.certificate.cls ?? "–", until: p.certificate.until ? date(p.certificate.until, df) : "–" })}</p>}
              {p.report.tips.length > 0 && (
                <ul className="list-disc space-y-1 pl-5">
                  {p.report.tips.map((x) => <li key={x.code}>{t(`energy.tip.${x.code}`, { units: x.units ?? "", pct: x.pct ?? 0 })}{x.saving > 0 && <span className="text-muted-foreground"> ({t("energy.perYear", { amount: m(x.saving) })})</span>}</li>)}
                </ul>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
      {unknown.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("energy.unknown", { count: unknown.length })}</CardTitle><p className="text-sm text-muted-foreground">{t("energy.noData", { year })}</p></CardHeader>
          <CardContent className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{[...unknown].sort(byName).map((p) => <Link key={p.id} href={`/properties/${p.id}`} className="hover:underline">{p.name}</Link>)}</CardContent>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">{t("energy.how")}</p>
    </div>
  );
}
