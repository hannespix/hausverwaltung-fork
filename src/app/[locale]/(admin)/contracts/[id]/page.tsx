import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { requireWriter } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { date, money } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { compareWithLease, contractHints, noticeDates, type ContractData } from "@/lib/contract-reader";
import { monthlyPrepaymentAt, rentColdAt } from "@/lib/rent-components";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CrudDialog } from "@/components/crud-dialog";
import { DeleteButton } from "@/components/delete-button";
import { SelectField, TextField } from "@/components/form-fields";
import { PageHead } from "@/components/page-head";
import { deleteContract, linkContract } from "@/server/actions/contracts";

const MONEY = ["rentCold", "prepayment", "deposit", "yearlyAmount"];

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const t = await getTranslations();
  const locale = await getLocale();
  const df = await getDateLocale(locale);
  const c = await prisma.contractReading.findFirst({
    where: { id: (await params).id, tenantId },
    include: { document: { select: { id: true, name: true } }, property: { select: { id: true, name: true } }, lease: { include: { components: true, adjustments: true, deposit: true, unit: { select: { label: true, area: true } } } } },
  });
  if (!c) notFound();
  const d = c.data as unknown as ContractData;
  const [currency, leases, properties] = await Promise.all([
    getTenantCurrency(tenantId),
    d.kind === "MIETE" ? prisma.lease.findMany({ where: { tenantId }, orderBy: { startDate: "desc" }, take: 1500, select: { id: true, unit: { select: { label: true, building: { select: { property: { select: { name: true } } } } } }, renters: { take: 1, select: { person: { select: { firstName: true, lastName: true } } } } } }) : [],
    prisma.property.findMany({ where: { tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const show = (k: string, v: unknown): string => {
    if (v == null || v === "") return t("contract.nothing");
    if (typeof v === "boolean") return t(v ? "common.yes" : "common.no");
    if (MONEY.includes(k)) return money(Number(v), locale, currency);
    if (k === "start" || k === "end") return date(String(v), df);
    if (k === "noticeMonths" || k === "renewalMonths" || k === "waiverMonths") return t("contract.months", { count: Number(v) });
    if (k === "area") return `${Number(v).toLocaleString(locale)} m²`;
    return String(v);
  };
  const fields = (["partner", "subject", "start", "end", ...(d.kind === "MIETE" ? ["rentCold", "prepayment", "deposit", "area", "persons"] : ["yearlyAmount"]), "noticeMonths", "renewalMonths", ...(d.kind === "MIETE" ? ["waiverMonths", "indexed", "stepped"] : [])] as (keyof ContractData)[]);
  const has = (k: keyof ContractData) => d[k] != null && d[k] !== "";
  const { end, noticeBy } = noticeDates(d, new Date());
  const l = c.lease;
  // Vertragsstand gegen Vertragsbeginn vergleichen, nicht gegen die heutige Miete
  const diff = l ? compareWithLease(d, {
    rentCold: rentColdAt(l.rentCold, l.adjustments, l.startDate), prepayment: monthlyPrepaymentAt(l.components, l.startDate), deposit: l.deposit ? Number(l.deposit.amount) : null, start: l.startDate.toISOString().slice(0, 10),
    end: l.endDate?.toISOString().slice(0, 10) ?? "", noticeMonths: l.noticePeriodM ?? null, area: Number(l.unit.area), indexed: l.adjustments.some((a) => a.type === "INDEX"),
  }) : [];
  const hints = contractHints(d);
  return (
    <div className="space-y-6">
      <PageHead title={c.title} subtitle={<>{t(`contract.kind.${d.kind}`)} · {t(c.source === "KI" ? "capture.byAi" : "capture.byRules")}</>} back={{ href: "/contracts", label: t("contract.title") }}>
        {c.document && <Button variant="outline" size="sm" render={<a href={`/api/documents/${c.document.id}`} target="_blank" rel="noreferrer" />}>{t("contract.open")}</Button>}
        <CrudDialog title={t("contract.link")} action={linkContract} trigger={<Button size="sm" variant="outline">{t("contract.link")}</Button>}>
          <input type="hidden" name="id" value={c.id} />
          <TextField name="title" label={t("contract.name")} defaultValue={c.title} />
          {leases.length > 0 && <SelectField name="leaseId" label={t("contract.lease")} defaultValue={c.leaseId ?? ""} options={[{ value: "", label: t("common.none") }, ...leases.map((x) => ({ value: x.id, label: `${x.renters[0] ? `${x.renters[0].person.lastName}, ${x.renters[0].person.firstName} · ` : ""}${x.unit.building.property.name} · ${x.unit.label}` }))]} />}
          <SelectField name="propertyId" label={t("ticket.property")} defaultValue={c.propertyId ?? ""} options={[{ value: "", label: t("common.none") }, ...properties.map((p) => ({ value: p.id, label: p.name }))]} />
        </CrudDialog>
        <DeleteButton action={deleteContract} id={c.id} redirectTo="/contracts" />
      </PageHead>
      {noticeBy && <p className="rounded-xl border bg-card px-4 py-3 text-sm">{t("contract.deadline", { end: date(end, df), notice: date(noticeBy, df) })}</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle className="text-base">{t("contract.data")}</CardTitle></CardHeader>
            <CardContent><dl className="divide-y text-sm">{fields.filter(has).map((k) => <div key={k} className="flex justify-between gap-4 py-1.5"><dt className="text-muted-foreground">{t(`contract.field.${k}`)}</dt><dd className="text-right font-medium">{show(k, d[k])}</dd></div>)}</dl>{fields.some((k) => !has(k)) && <p className="mt-3 text-xs text-muted-foreground">{t("contract.missing", { list: fields.filter((k) => !has(k)).map((k) => t(`contract.field.${k}`)).join(", ") })}</p>}</CardContent>
          </Card>
          {l && (
            <Card>
              <CardHeader><CardTitle className="text-base">{t("contract.compare")}</CardTitle><Link href={`/leases/${l.id}`} className="text-sm underline">{l.unit.label}</Link></CardHeader>
              <CardContent className="space-y-1 text-sm">
                {diff.length === 0 ? <p>{t("contract.same")}</p> : diff.map((x) => <p key={x.field}>{t("contract.differs", { field: t(`contract.field.${x.field}`), contract: show(x.field, x.contract), stored: show(x.field, x.stored) })}</p>)}
              </CardContent>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          {hints.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-base">{t("contract.hintTitle")}</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">{hints.map((h) => <p key={h} className="flex gap-2"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />{t(`contract.hint.${h}`)}</p>)}</CardContent>
            </Card>
          )}
          <Card>
            <CardHeader><CardTitle className="text-base">{t("contract.clauses")}</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {d.clauses.length === 0 && <p className="text-muted-foreground">{t("contract.noClauses")}</p>}
              {d.clauses.map((x, i) => <div key={i}><Badge variant="outline">{t(`contract.clause.${x.kind}`)}</Badge><blockquote className="mt-1 border-l-2 pl-3 text-muted-foreground">{x.quote}</blockquote></div>)}
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground">{t("contract.disclaimer")}</p>
        </div>
      </div>
    </div>
  );
}
