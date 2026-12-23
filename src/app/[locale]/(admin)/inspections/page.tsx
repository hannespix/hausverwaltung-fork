import { getLocale, getTranslations } from "next-intl/server";
import { requireStaff, roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { byName } from "@/lib/utils";
import { prisma } from "@/lib/prisma";
import { date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NewInspection } from "@/components/inspection-form";
import { PageHead } from "@/components/page-head";

const DUE_DAYS = 365;

export default async function InspectionsPage() {
  const user = await requireStaff();
  const t = await getTranslations();
  const df = await getDateLocale(await getLocale());
  const canWrite = roleAllows(user.role, WRITE_ROLES);
  const [list, props] = await Promise.all([
    prisma.inspection.findMany({ where: { tenantId: user.tenantId }, include: { property: { select: { name: true } }, items: { select: { rating: true } } }, orderBy: [{ status: "asc" }, { date: "desc" }], take: 100 }),
    prisma.property.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true, inspections: { orderBy: { date: "desc" }, take: 1, select: { date: true } } } }),
  ]);
  props.sort(byName);
  const limit = new Date(new Date().getTime() - DUE_DAYS * 86_400_000);
  const due = props.filter((p) => !p.inspections[0] || p.inspections[0].date < limit);
  return (
    <div className="space-y-6">
      <PageHead title={t("inspection.title")} subtitle={t("inspection.subtitle")} />
      {canWrite && props.length > 0 && <Card><CardContent><NewInspection properties={props.map((p) => ({ id: p.id, name: p.name }))} inspector={user.name ?? ""} /></CardContent></Card>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">{t("inspection.list")}</CardTitle></CardHeader>
          <CardContent className="divide-y">
            {list.length === 0 && <p className="text-sm text-muted-foreground">{t("inspection.empty")}</p>}
            {list.map((i) => {
              const bad = i.items.filter((x) => x.rating === "MANGEL" || x.rating === "GEFAHR").length;
              return (
                <Link key={i.id} href={`/inspections/${i.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:bg-muted/50">
                  <span><span className="font-medium">{i.property.name}</span><span className="block text-muted-foreground">{date(i.date, df)}{i.inspector ? ` · ${i.inspector}` : ""}</span></span>
                  <Badge variant={i.status === "OFFEN" ? "outline" : bad ? "destructive" : "secondary"}>{i.status === "OFFEN" ? t("inspection.running") : t("inspection.defects", { count: bad })}</Badge>
                </Link>
              );
            })}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">{t("inspection.due")}</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {due.length === 0 && <p className="text-muted-foreground">{t("inspection.noneDue")}</p>}
            {due.slice(0, 30).map((p) => <div key={p.id} className="flex justify-between gap-3"><span>{p.name}</span><span className="shrink-0 text-muted-foreground">{p.inspections[0] ? date(p.inspections[0].date, df) : t("inspection.never")}</span></div>)}
            {due.length > 30 && <p className="text-muted-foreground">{t("check.more", { count: due.length - 30 })}</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
