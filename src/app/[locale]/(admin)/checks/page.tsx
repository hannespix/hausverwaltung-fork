import { getLocale, getTranslations } from "next-intl/server";
import { requireWriter } from "@/lib/rbac";
import { date, money } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { loadAnomalies, loadInvoiceChecks } from "@/server/insights";
import type { Anomaly } from "@/lib/anomalies";
import type { InvoiceFinding } from "@/lib/invoice-check";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHead } from "@/components/page-head";

const METERS = ["WASSER_KALT", "WASSER_WARM", "WAERME", "GAS", "STROM"];
const COMBINED = ["WASSER_GESAMT", "HEIZUNG_GESAMT"];

// Prüfung: Auffälligkeiten in Kosten, Verbrauch und Schäden sowie Eingangsrechnungen im Vergleich
export default async function ChecksPage() {
  const user = await requireWriter();
  const t = await getTranslations();
  const locale = await getLocale();
  const [anomalies, invoices, currency, df] = await Promise.all([loadAnomalies(user.tenantId), loadInvoiceChecks(user.tenantId), getTenantCurrency(user.tenantId), getDateLocale(locale)]);
  const m = (n: number) => money(n, locale, currency);
  const type = (k: string) => (METERS.includes(k) ? t(`meterType.${k}`) : COMBINED.includes(k) ? t(`check.${k}`) : t(`costType.${k}`));
  const text = (a: Anomaly) => {
    switch (a.code) {
      case "costUp": return t(a.running ? "check.costUpRunning" : "check.costUp", { type: type(a.type), year: a.year, now: m(a.now), before: m(a.before), pct: a.pct });
      case "costMissing": return t("check.costMissing", { type: type(a.type), year: a.year, before: m(a.before) });
      case "benchmark": return t("check.benchmark", { type: type(a.type), year: a.year, value: m(a.cents / 100), average: m(a.average / 100) });
      case "usageUp": return t("check.usageUp", { type: type(a.type), unit: a.unit, year: a.year, now: a.now.toLocaleString(locale), before: a.before.toLocaleString(locale), pct: a.pct });
      case "usageZero": return t("check.usageZero", { type: type(a.type), unit: a.unit, year: a.year });
      case "repairs": return t("check.repairs", { perSqm: m(a.perSqm), perYear: m(a.perYear) });
      case "repeated": return t("check.repeated", { kind: t(`damageKind.${a.kind}`), count: a.count, last: date(a.last, df) });
    }
  };
  const invoiceText = (f: InvoiceFinding) => {
    switch (f.code) {
      case "duplicate": return t("invoiceCheck.duplicate", { number: f.number });
      case "newIban": return t("invoiceCheck.newIban");
      case "offer": return t(f.level ? "invoiceCheck.overOffer" : "invoiceCheck.offerOk", { ticket: f.ticket, offer: m(f.offer), diff: m(f.diff) });
      case "previousYear": return t("invoiceCheck.previousYear", { type: type(f.type), before: m(f.before), now: m(f.now), pct: `${f.pct > 0 ? "+" : ""}${f.pct}` });
      case "lastInvoice": return t("invoiceCheck.lastInvoice", { before: m(f.before), date: date(f.date, df), pct: `${f.pct > 0 ? "+" : ""}${f.pct}` });
      case "unreadable": return t("invoiceCheck.unreadable");
    }
  };
  const href = (a: Anomaly) => (a.code === "repeated" ? "/tickets" : a.code === "usageUp" || a.code === "usageZero" ? `/properties/${a.propertyId}/meters` : `/statements?propertyId=${a.propertyId}`);
  const dot = (level: number) => <span aria-hidden className={`mt-1.5 size-2.5 shrink-0 rounded-full ${level === 2 ? "bg-destructive" : level ? "bg-amber-500" : "bg-emerald-500"}`} />;
  return (
    <div className="space-y-6">
      <PageHead title={t("check.title")} subtitle={t("check.subtitle")} />
      <Card>
        <CardHeader><CardTitle className="text-base">{t("check.anomalies")} <Badge variant="secondary">{anomalies.length}</Badge></CardTitle></CardHeader>
        <CardContent className="divide-y">
          {anomalies.length === 0 && <p className="text-sm text-muted-foreground">{t("check.none")}</p>}
          {anomalies.slice(0, 100).map((a, i) => (
            <Link key={i} href={href(a)} className="flex gap-3 py-2.5 text-sm hover:bg-muted/50">
              {dot(a.level)}
              <span className="min-w-0"><span className="font-medium">{a.property}</span><br />{text(a)}</span>
            </Link>
          ))}
          {anomalies.length > 100 && <p className="pt-3 text-sm text-muted-foreground">{t("check.more", { count: anomalies.length - 100 })}</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">{t("invoiceCheck.title")}</CardTitle><p className="text-sm text-muted-foreground">{t("invoiceCheck.subtitle")}</p></CardHeader>
        <CardContent className="divide-y">
          {invoices.length === 0 && <p className="text-sm text-muted-foreground">{t("invoiceCheck.empty")}</p>}
          {invoices.map((i) => (
            <div key={i.id} className="space-y-1 py-3 text-sm">
              <div className="flex flex-wrap justify-between gap-x-4">
                <a href={`/api/documents/${i.id}`} target="_blank" rel="noreferrer" className="min-w-0 font-medium break-words hover:underline">{i.company || i.name}</a>
                <span className="tabular-nums">{i.total != null ? m(i.total) : "–"}</span>
              </div>
              <div className="text-muted-foreground">{[i.number, i.date && date(i.date, df), i.property].filter(Boolean).join(" · ")}</div>
              {i.pending ? <p className="text-muted-foreground">{t("invoiceCheck.pending")}</p> : i.findings.length === 0 ? <p className="text-muted-foreground">{t("invoiceCheck.nothing")}</p> : i.findings.map((f) => <p key={f.code} className="flex gap-2">{dot(f.level)}<span>{invoiceText(f)}</span></p>)}
            </div>
          ))}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">{t("check.source")}</p>
    </div>
  );
}
