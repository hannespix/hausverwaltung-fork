import { getLocale, getTranslations } from "next-intl/server";
import { requireWriter } from "@/lib/rbac";
import { byName } from "@/lib/utils";
import { prisma } from "@/lib/prisma";
import { date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { contractHints, noticeDates, type ContractData } from "@/lib/contract-reader";
import { aiReady } from "@/server/ai-read";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ContractForm } from "@/components/contract-form";
import { PageHead } from "@/components/page-head";

export default async function ContractsPage() {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const t = await getTranslations();
  const df = await getDateLocale(await getLocale());
  const now = new Date();
  const [list, ai, properties, documents] = await Promise.all([
    prisma.contractReading.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 300, include: { property: { select: { name: true } } } }),
    aiReady(tenantId), prisma.property.findMany({ where: { tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.document.findMany({ where: { tenantId, category: "VERTRAG" }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, name: true } }),
  ]);
  properties.sort(byName);
  const rows = list.map((c) => { const data = c.data as unknown as ContractData; return { c, data, hints: contractHints(data).length, ...noticeDates(data, now) }; })
    .sort((a, b) => (a.noticeBy ? +a.noticeBy : Infinity) - (b.noticeBy ? +b.noticeBy : Infinity));
  const soon = +now + 90 * 86_400_000;
  return (
    <div className="space-y-6">
      <PageHead title={t("contract.title")} subtitle={t("contract.subtitle")} />
      <Card><CardHeader><CardTitle className="text-base">{t("contract.new")}</CardTitle></CardHeader><CardContent><ContractForm ai={ai} properties={properties} documents={documents} /></CardContent></Card>
      <Card>
        <CardContent className="divide-y">
          {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("contract.empty")}</p>}
          {rows.map(({ c, data, hints, end, noticeBy }) => (
            <Link key={c.id} href={`/contracts/${c.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm hover:bg-muted/50">
              <span className="min-w-0"><span className="font-medium">{c.title}</span><span className="block text-muted-foreground">{[t(`contract.kind.${data.kind}`), data.partner, c.property?.name].filter(Boolean).join(" · ")}</span></span>
              <span className="flex flex-wrap gap-2">
                {hints > 0 && <Badge variant="secondary">{t("contract.hints", { count: hints })}</Badge>}
                {noticeBy && <Badge variant={+noticeBy < soon ? "destructive" : "outline"}>{+noticeBy < +now - 86_400_000 ? t("contract.ends", { date: date(end, df) }) : t("contract.noticeBy", { date: date(noticeBy, df) })}</Badge>}
              </span>
            </Link>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
