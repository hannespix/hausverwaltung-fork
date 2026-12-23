import { getLocale, getTranslations } from "next-intl/server";
import { Wallet } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LazyDialog } from "@/components/lazy-dialog";
import { loadLeasePaymentDialog } from "@/server/actions/dialogs";
import { getDateLocale } from "@/lib/date-locale";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { date, money } from "@/lib/format";
import { unpaidItems } from "@/server/open-items";

const SHOWN = 6;

/** Offene Forderungen eines Vertrags mit „Zahlung erfassen“; auf der Vertrags- und der Personenseite. */
export async function LeaseOpenItemsCard({ tenantId, leaseId, place, hideEmpty }: { tenantId: string; leaseId: string; place?: string; hideEmpty?: boolean }) {
  const t = await getTranslations();
  const locale = await getLocale();
  const [items, currency, df] = await Promise.all([unpaidItems(tenantId, leaseId), getTenantCurrency(tenantId), getDateLocale(locale)]);
  if (hideEmpty && items.length === 0) return null; // beendeter Vertrag ohne Rückstand
  const total = items.reduce((s, i) => s + Math.round(i.open * 100), 0) / 100;
  return (
    <Card data-testid="lease-open-items">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">
          {t("leasePayment.openTitle")}
          {place && <span className="font-normal text-muted-foreground"> · {place}</span>}
        </CardTitle>
        <LazyDialog load={loadLeasePaymentDialog} id={leaseId} trigger={{ label: t("leasePayment.record"), icon: <Wallet className="size-4" />, text: true }} />
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {items.length === 0 ? (
          <p className="text-muted-foreground">{t("leasePayment.noClaims")}</p>
        ) : (
          <>
            {items.slice(0, SHOWN).map((i) => (
              <div key={i.id} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  {t(`chargeType.${i.type}`)} {date(i.period, df)}
                  <span className="text-muted-foreground"> · {t("leasePayment.due", { date: date(i.dueDate, df) })}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {i.status === "OVERDUE" && <Badge variant="destructive">{t("finances.statusOVERDUE")}</Badge>}
                  <span className="tabular-nums">{money(i.open, locale, currency)}</span>
                </span>
              </div>
            ))}
            {items.length > SHOWN && <p className="text-muted-foreground">{t("leasePayment.more", { count: items.length - SHOWN })}</p>}
            <div className="flex items-center justify-between gap-3 border-t pt-1 font-medium">
              <Link href={`/finances?lease=${leaseId}&status=ALL`} className="hover:underline">
                {t("leasePayment.all")}
              </Link>
              <span className="tabular-nums">{money(total, locale, currency)}</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
