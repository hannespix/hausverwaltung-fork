import { Pencil } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { requireStaff, roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { money } from "@/lib/format";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { loadPlans } from "@/server/insights";
import { byName } from "@/lib/utils";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CrudDialog } from "@/components/crud-dialog";
import { TextField } from "@/components/form-fields";
import { Figure, PageHead } from "@/components/page-head";
import { saveComponent } from "@/server/actions/planning";

// Vorausschauende Instandhaltung: Übersicht aller Objekte, mit ?id= die Bauteile eines Objekts
export default async function MaintenancePlanPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const user = await requireStaff();
  const t = await getTranslations();
  const locale = await getLocale();
  const canWrite = roleAllows(user.role, WRITE_ROLES);
  const [all, currency] = await Promise.all([loadPlans(user.tenantId), getTenantCurrency(user.tenantId)]);
  const m = (n: number) => money(n, locale, currency);
  const one = id ? all.find((p) => p.id === id) : undefined;
  const kind = (k: string) => t(`plan.kind.${k}`);
  const list = one ? [one] : [...all].sort((a, b) => b.plan.overdue.length - a.plan.overdue.length || b.plan.total - a.plan.total || byName(a, b));
  const years = all[0]?.plan.years.map((y, i) => ({ year: y.year, total: list.reduce((s, p) => s + p.plan.years[i].total, 0), parts: list.flatMap((p) => p.plan.years[i].parts) })) ?? [];
  const max = Math.max(1, ...years.map((y) => y.total));
  const total = years.reduce((s, y) => s + y.total, 0);
  const blank = list.filter((p) => p.plan.parts.every((x) => x.year == null)).length;
  const overdue = list.reduce((s, p) => s + p.plan.overdue.length, 0);
  return (
    <div className="space-y-6">
      <PageHead title={one ? t("plan.titleOne", { name: one.name }) : t("plan.title")} subtitle={t("plan.subtitle")} back={one && { href: "/maintenance-plan", label: t("plan.title") }} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label={t("plan.total")} value={total ? m(total) : "–"} />
        <Figure label={t("plan.perYear")} value={total ? m(Math.ceil(total / 10)) : "–"} hint={t("plan.perYearHint")} />
        <Figure label={t("plan.overdue")} value={String(overdue)} tone={overdue ? "bad" : undefined} />
        {one ? <Figure label={t("plan.reserve")} value={one.reserve == null ? "–" : m(one.reserve)} tone={one.reserve != null && one.reserve < total ? "warn" : undefined} /> : <Figure label={t("plan.properties")} value={String(all.length)} />}
      </div>
      {blank > 0 && <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm">{one ? t("plan.blankOne") : t("plan.blank", { count: blank })}</p>}
      <Card>
        <CardHeader><CardTitle className="text-base">{t("plan.years")}</CardTitle></CardHeader>
        <CardContent className="space-y-1.5">
          {years.map((y) => (
            <div key={y.year} className="grid grid-cols-[3rem_1fr_7rem] items-center gap-3 text-sm">
              <span className="text-muted-foreground tabular-nums">{y.year}</span>
              <span className="h-5 rounded bg-muted"><span className="block h-full rounded bg-primary/70" style={{ width: `${(y.total / max) * 100}%` }} title={[...new Set(y.parts)].map(kind).join(", ")} /></span>
              <span className="text-right tabular-nums">{y.total ? m(y.total) : "–"}</span>
              {one && y.parts.length > 0 && <span className="col-start-2 text-xs text-muted-foreground">{y.parts.map(kind).join(", ")}</span>}
            </div>
          ))}
        </CardContent>
      </Card>
      {one ? (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("plan.components")}</CardTitle></CardHeader>
          <CardContent className="divide-y">
            {one.plan.parts.map((p) => {
              const late = p.due != null && one.plan.overdue.includes(p.kind);
              return (
                <div key={p.kind} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <span className="font-medium">{kind(p.kind)}</span>{late && <Badge variant="destructive" className="ml-2">{t("plan.late")}</Badge>}
                    <div className="text-muted-foreground">{p.year == null ? t("plan.unknownYear") : t(p.assumed ? "plan.assumed" : "plan.since", { year: p.year, due: p.due!, lifetime: p.lifetime })}{p.note ? ` · ${p.note}` : ""}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="text-right tabular-nums">{p.estimated ? t("plan.about", { amount: m(p.cost) }) : m(p.cost)}</span>
                    {canWrite && (
                      <CrudDialog title={kind(p.kind)} action={saveComponent} trigger={<Button variant="ghost" size="icon" aria-label={t("common.edit")} title={t("common.edit")}><Pencil className="size-4" /></Button>}>
                        <input type="hidden" name="propertyId" value={one.id} /><input type="hidden" name="kind" value={p.kind} />
                        <TextField name="year" type="number" label={t("plan.yearField")} required={false} defaultValue={p.assumed ? undefined : (p.year ?? undefined)} />
                        <TextField name="lifetimeYears" type="number" label={t("plan.lifetimeField", { years: p.lifetime })} required={false} defaultValue={p.ownLifetime ? p.lifetime : undefined} />
                        <TextField name="cost" label={t("plan.costField")} required={false} defaultValue={p.estimated ? undefined : p.cost.toFixed(2).replace(".", ",")} />
                        <TextField name="note" label={t("offer.note")} required={false} defaultValue={p.note ?? undefined} />
                      </CrudDialog>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="divide-y">
            {list.length === 0 && <p className="text-sm text-muted-foreground">{t("plan.empty")}</p>}
            {list.map((p) => (
              <Link key={p.id} href={`/maintenance-plan?id=${p.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:bg-muted/50">
                <span className="min-w-0"><span className="font-medium">{p.name}</span><span className="block text-muted-foreground">{p.plan.overdue.length ? t("plan.overdueList", { list: p.plan.overdue.map(kind).join(", ") }) : p.plan.unknown.length ? t("plan.unknownCount", { count: p.plan.unknown.length }) : t("plan.fine")}</span></span>
                <span className="shrink-0 tabular-nums">{p.plan.total ? m(p.plan.total) : "–"}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">{t("plan.how")}</p>
    </div>
  );
}
