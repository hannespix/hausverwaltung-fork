import { FileText, Send } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { requireWriter } from "@/lib/rbac";
import { byName } from "@/lib/utils";
import { prisma } from "@/lib/prisma";
import { date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { recentPeriods } from "@/lib/report-period";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ActionButton } from "@/components/action-button";
import { CrudDialog } from "@/components/crud-dialog";
import { SelectField } from "@/components/form-fields";
import { PageHead } from "@/components/page-head";
import { ReportCycle } from "@/components/report-cycle";
import { makeOwnerReport, sendOwnerReport } from "@/server/actions/owner-reports";

export default async function OwnerReportsPage() {
  const user = await requireWriter();
  const t = await getTranslations();
  const df = await getDateLocale(await getLocale());
  const props = await prisma.property.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true, ownerReportCycle: true, ownerReports: { orderBy: { periodTo: "desc" }, take: 3 } } });
  props.sort(byName);
  const periods = recentPeriods(new Date()).map((k) => ({ value: k, label: k.replace("-Q", ` ${t("ownerReport.quarter")} `) }));
  return (
    <div className="space-y-6">
      <PageHead title={t("ownerReport.pageTitle")} subtitle={t("ownerReport.subtitle")}>
        {props.length > 0 && (
          <CrudDialog title={t("ownerReport.new")} submitLabel={t("common.create")} action={makeOwnerReport} trigger={<Button size="sm">{t("ownerReport.new")}</Button>}>
            <SelectField name="propertyId" label={t("ticket.property")} options={props.map((p) => ({ value: p.id, label: p.name }))} />
            <SelectField name="period" label={t("ownerReport.period")} options={periods} />
          </CrudDialog>
        )}
      </PageHead>
      <Card>
        <CardContent className="divide-y">
          {props.length === 0 && <p className="text-sm text-muted-foreground">{t("plan.empty")}</p>}
          {props.map((p) => (
            <div key={p.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="font-medium">{p.name}</div>
                {p.ownerReports.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
                    {r.documentId ? <a href={`/api/documents/${r.documentId}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline"><FileText className="size-4" />{date(r.periodFrom, df)} – {date(r.periodTo, df)}</a> : <span className="text-muted-foreground">{date(r.periodFrom, df)} – {date(r.periodTo, df)}</span>}
                    {r.documentId && <ActionButton action={sendOwnerReport} fields={{ id: r.id }} size="sm" variant="ghost"><Send className="size-4" />{t("ownerReport.send")}</ActionButton>}
                  </div>
                ))}
              </div>
              <ReportCycle propertyId={p.id} cycle={p.ownerReportCycle} name={p.name} />
            </div>
          ))}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">{t("ownerReport.how")}</p>
    </div>
  );
}
