import { CalendarCheck, Check, CircleHelp, FileDown, X } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireWriter } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { date, money, slotTime } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { scoreApplicant } from "@/lib/applicants";
import { suggestSlots } from "@/lib/poll";
import { loadUnitDossier } from "@/server/unit-dossier";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ActionButton } from "@/components/action-button";
import { ApplicantDialog } from "@/components/applicant-dialog";
import { CrudDialog } from "@/components/crud-dialog";
import { DeleteButton } from "@/components/delete-button";
import { TextField } from "@/components/form-fields";
import { Figure, PageHead } from "@/components/page-head";
import { PhoneLink } from "@/components/phone-link";
import { acceptApplicant, deleteApplicant, inviteApplicant, purgeApplicants, rejectApplicants } from "@/server/actions/applicants";

const ORDER = { ZUSAGE: 0, EINGELADEN: 1, NEU: 2, ABSAGE: 3 };

// Neuvermietung einer Wohnung: Eckdaten, Exposé, Bewerbungen mit sachlicher Vorauswahl
export default async function UnitLeasingPage({ params }: { params: Promise<{ unitId: string }> }) {
  const { unitId } = await params;
  const user = await requireWriter();
  const t = await getTranslations();
  const locale = await getLocale();
  const now = new Date();
  const [d, list, currency, df] = await Promise.all([
    loadUnitDossier(user.tenantId, unitId, now), prisma.applicant.findMany({ where: { unitId, tenantId: user.tenantId }, orderBy: { createdAt: "asc" } }),
    getTenantCurrency(user.tenantId), getDateLocale(locale),
  ]);
  if (!d) notFound();
  const l = d.listing;
  const m = (n: number) => money(n, locale, currency);
  const warm = l.rentCold != null ? l.rentCold + (l.prepayment ?? 0) : null;
  const lastEnd = d.current?.endDate ? new Date(+d.current.endDate + 86_400_000) : null;
  const free = l.availableFrom ?? lastEnd ?? (d.current ? null : now);
  const ranked = list.map((a) => ({ a: { ...a, netIncome: a.netIncome == null ? null : Number(a.netIncome) }, ...scoreApplicant({ ...a, netIncome: a.netIncome == null ? null : Number(a.netIncome) }, { warm, area: l.area, free }) })).sort((x, y) => ORDER[x.a.status] - ORDER[y.a.status] || y.score - x.score);
  const open = list.filter((a) => a.status === "NEU" || a.status === "EINGELADEN").length;
  const taken = list.some((a) => a.status === "ZUSAGE");
  return (
    <div className="space-y-6">
      <PageHead title={t("applicant.title", { unit: l.unitLabel })} subtitle={<>{d.property.name} · {l.street}, {l.city}</>} back={{ href: "/leasing", label: t("leasing.title") }}>
        <Button variant="outline" size="sm" render={<a href={`/api/unit-file/${unitId}/expose?locale=${locale}`} />}><FileDown className="size-4" />{t("expose.download")}</Button>
        <ApplicantDialog unitId={unitId} />
      </PageHead>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label={t("expose.warm")} value={warm != null ? m(warm) : "–"} />
        <Figure label={t("unitDossier.area")} value={`${l.area.toLocaleString(locale)} m²`} />
        <Figure label={t("expose.from")} value={free ? date(free, df) : t("applicant.let")} />
        <Figure label={t("applicant.count")} value={String(list.length)} />
      </div>
      <p className="text-sm text-muted-foreground">{t("applicant.fair")} <Link href={`/units/${unitId}`} className="underline">{t("applicant.unitFile")}</Link></p>
      {warm == null && <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm">{t("applicant.noRent")}</p>}
      {list.length === 0 && <p className="text-sm text-muted-foreground">{t("applicant.empty")}</p>}
      <div className="space-y-3">
        {ranked.map(({ a, score, reasons }) => {
          const name = `${a.firstName} ${a.lastName}`.trim();
          const active = a.status === "NEU" || a.status === "EINGELADEN";
          return (
            <Card key={a.id} className={a.status === "ABSAGE" ? "opacity-60" : ""}>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{name}</span>
                      <Badge variant={a.status === "ZUSAGE" ? "default" : "outline"}>{t(`applicant.status.${a.status}`)}</Badge>
                      <Badge variant="secondary" title={t("applicant.scoreHint")}>{t("applicant.score", { score })}</Badge>
                    </div>
                    <div className="text-sm text-muted-foreground">{a.phone && <PhoneLink phone={a.phone} />}{a.phone && a.email ? " · " : ""}{a.email}</div>
                    {a.viewingAt && <div className="text-sm">{t("applicant.viewing", { date: slotTime(a.viewingAt, df) })}</div>}
                  </div>
                  <div className="flex items-center">
                    <ApplicantDialog applicant={{ ...a, moveIn: a.moveIn?.toISOString().slice(0, 10) ?? null }} />
                    <DeleteButton action={deleteApplicant} id={a.id} />
                  </div>
                </div>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {reasons.map((r) => {
                    const Icon = r.ok === null ? CircleHelp : r.ok ? Check : X;
                    return <li key={r.code} className={`inline-flex items-center gap-1 ${r.ok === false ? "text-destructive" : r.ok === null ? "text-muted-foreground" : ""}`}><Icon className="size-4" aria-hidden />{t(`applicant.reason.${r.code}`, { pct: "pct" in r ? r.pct : 0, persons: "persons" in r ? r.persons : 0, sqm: "sqm" in r ? r.sqm : 0, days: "days" in r ? r.days : 0, when: "early" in r ? t(r.early ? "applicant.earlier" : "applicant.later") : "" })}</li>;
                  })}
                </ul>
                {a.message && <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">{t("applicant.message")}</summary><p className="mt-1 whitespace-pre-wrap">{a.message}</p></details>}
                <div className="flex flex-wrap items-start gap-2">
                  {active && (
                    <CrudDialog title={t("applicant.invite", { name })} submitLabel={t("applicant.inviteSubmit")} action={inviteApplicant} trigger={<Button size="sm" variant="outline"><CalendarCheck className="size-4" />{t(a.viewingAt ? "applicant.reschedule" : "applicant.inviteButton")}</Button>}>
                      <input type="hidden" name="id" value={a.id} />
                      <TextField name="viewingAt" type="datetime-local" label={t("applicant.viewingAt")} defaultValue={a.viewingAt?.toISOString().slice(0, 16) ?? suggestSlots(now)[2]} />
                      {a.email && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="send" defaultChecked className="size-4" />{t("applicant.sendMail")}</label>}
                    </CrudDialog>
                  )}
                  {active && !taken && <form action={acceptApplicant}><input type="hidden" name="id" value={a.id} /><Button type="submit" size="sm">{t("applicant.accept")}</Button></form>}
                  {active && <ActionButton action={rejectApplicants} fields={{ id: a.id, ...(a.email ? { send: "on" } : {}) }} size="sm" variant="ghost">{t(a.email ? "applicant.rejectMail" : "applicant.reject")}</ActionButton>}
                  {a.status === "ZUSAGE" && a.personId && <Button size="sm" variant="outline" render={<Link href={`/units/${unitId}`} />}>{t("applicant.lease")}</Button>}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {taken && open > 0 && <ActionButton action={rejectApplicants} fields={{ unitId, send: "on" }} variant="outline" size="sm">{t("applicant.rejectRest", { count: open })}</ActionButton>}
        {list.some((a) => a.status === "ABSAGE") && <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><DeleteButton action={purgeApplicants} id={unitId} label={t("applicant.purge")} description={t("applicant.purgeDesc")} />{t("applicant.purge")}</span>}
      </div>
    </div>
  );
}
