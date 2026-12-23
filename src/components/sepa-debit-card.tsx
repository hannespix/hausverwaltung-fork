import { getLocale, getTranslations } from "next-intl/server";
import { Download, Settings2 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireStaff } from "@/lib/rbac";
import { money } from "@/lib/format";
import { supportsEuroExports } from "@/lib/currency";
import { creditorProblems, nextCollectionDate } from "@/lib/sepa-debit";
import { loadCreditor, loadDebitPlan } from "@/server/sepa";
import { updateSepaConfig } from "@/server/actions/sepa";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CrudDialog } from "@/components/crud-dialog";
import { SelectField, TextField } from "@/components/form-fields";

/** Lastschrifteinzug: Angaben des Gläubigers, Vorschau zum nächsten Einzugstag und Datei für die Bank. */
export async function SepaDebitCard() {
  const user = await requireStaff();
  const creditor = await loadCreditor(user.tenantId);
  if (!creditor || !supportsEuroExports(creditor.currency)) return null;
  const [t, tc, locale] = [await getTranslations("sepa"), await getTranslations("common"), await getLocale()];
  const problems = creditorProblems(creditor);
  const now = new Date();
  const date = nextCollectionDate(now);
  const [plan, accounts] = await Promise.all([
    loadDebitPlan(user.tenantId, date, now),
    prisma.account.findMany({ where: { tenantId: user.tenantId, iban: { not: null } }, select: { id: true, name: true, iban: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const dateText = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(date);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">{t("title")}</CardTitle>
        {user.role === "ADMIN" && (
          <CrudDialog
            trigger={
              <Button size="sm" variant="outline">
                <Settings2 className="size-4" />
                {t("settings")}
              </Button>
            }
            title={t("settings")}
            action={updateSepaConfig}
            submitLabel={tc("save")}
          >
            <TextField name="creditorId" label={t("creditorId")} defaultValue={creditor.id} required={false} />
            <p className="text-xs text-muted-foreground">{t("creditorIdHint")}</p>
            <SelectField
              name="accountId"
              label={t("account")}
              options={[{ value: "", label: tc("none") }, ...accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.iban})` }))]}
              defaultValue={creditor.account?.id ?? ""}
            />
            <TextField name="creditorName" label={t("creditorName")} defaultValue={creditor.ownName ?? ""} required={false} />
            <p className="text-xs text-muted-foreground">{t("creditorNameHint")}</p>
          </CrudDialog>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {problems.length > 0 ? (
          <div role="status">
            <p>{t("incomplete")}</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {problems.map((p) => <li key={p}>{t(`problem.${p}`)}</li>)}
            </ul>
          </div>
        ) : (
          <>
            <p>{t("preview", { date: dateText, count: plan.entries.length, total: money(plan.total, locale, "EUR", true) })}</p>
            <form action="/api/export/sepa" target="_blank" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="locale" value={locale} />
              <div className="space-y-2">
                <Label htmlFor="sepa-date">{t("date")}</Label>
                <Input id="sepa-date" name="date" type="date" required defaultValue={date.toISOString().slice(0, 10)} className="w-auto" />
              </div>
              <Button type="submit" size="sm">
                <Download className="size-4" />
                {t("download")}
              </Button>
            </form>
            <p className="text-xs text-muted-foreground">{t("hint")}</p>
          </>
        )}
        {plan.skipped.length > 0 && (
          <div>
            <p>{t("skipped")}</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {plan.skipped.map((s) => <li key={s.label}>{s.label}, {s.debtorName}: {t(`skip.${s.reason}`)}</li>)}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
