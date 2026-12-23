import { FileDown } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireStaff, roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DeleteButton } from "@/components/delete-button";
import { InspectionForm } from "@/components/inspection-form";
import { PageHead } from "@/components/page-head";
import { deleteInspection } from "@/server/actions/inspections";

export default async function InspectionPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const canWrite = roleAllows(user.role, WRITE_ROLES);
  const t = await getTranslations();
  const locale = await getLocale();
  const df = await getDateLocale(locale);
  const i = await prisma.inspection.findFirst({ where: { id: (await params).id, tenantId: user.tenantId }, include: { items: { orderBy: { position: "asc" } }, property: { select: { name: true } } } });
  if (!i) notFound();
  const items = i.items.map((x) => ({ id: x.id, label: x.label ?? t(`inspection.item.${x.key}`), rating: x.rating, note: x.note, ticketId: x.ticketId }));
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHead title={i.property.name} subtitle={[date(i.date, df), i.inspector].filter(Boolean).join(" · ")} back={{ href: "/inspections", label: t("inspection.title") }}>
        {canWrite && <Button variant="outline" size="sm" render={<a href={`/api/inspections/${i.id}/pdf?locale=${locale}`} />}><FileDown className="size-4" />{t("inspection.pdf")}</Button>}
        {canWrite && <DeleteButton action={deleteInspection} id={i.id} redirectTo="/inspections" />}
      </PageHead>
      {i.status === "OFFEN" && canWrite ? <InspectionForm id={i.id} note={i.note ?? ""} items={items} /> : (
        <Card>
          <CardContent className="divide-y">
            {items.map((x) => (
              <div key={x.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm">
                <div className="min-w-0"><span className="font-medium">{x.label}</span>{x.note && <p className="whitespace-pre-wrap text-muted-foreground">{x.note}</p>}{x.ticketId && <Link href={`/tickets/${x.ticketId}`} className="underline">{t("inspection.toTicket")}</Link>}</div>
                <Badge variant={x.rating === "GEFAHR" || x.rating === "MANGEL" ? "destructive" : "secondary"}>{t(`inspection.rating.${x.rating}`)}</Badge>
              </div>
            ))}
            {i.note && <p className="py-3 text-sm whitespace-pre-wrap">{i.note}</p>}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
