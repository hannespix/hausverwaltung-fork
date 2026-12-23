"use client";

import { useState } from "react";
import { Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CrudDialog } from "@/components/crud-dialog";
import { SelectField, TextField } from "@/components/form-fields";
import { recordLeasePayment } from "@/server/actions/lease-payments";
import { allocateOldestFirst, toCents } from "@/lib/payment-allocation";
import { money } from "@/lib/format";

/** Offene Forderung des Vertrags, älteste zuerst. */
export type LeaseClaim = { id: string; label: string; openCents: number; overdue: boolean };

/** Zahlung eines Mieters erfassen: verteilt sich auf die ältesten offenen Forderungen, Vorschau beim Tippen. */
export function LeasePaymentDialog({
  leaseId,
  title,
  claims,
  accounts,
  today,
  currency = "EUR",
}: {
  leaseId: string;
  title: string;
  claims: LeaseClaim[];
  accounts: { value: string; label: string }[];
  today: string;
  currency?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const overdue = claims.filter((c) => c.overdue).reduce((s, c) => s + c.openCents, 0);
  const total = claims.reduce((s, c) => s + c.openCents, 0);
  const [amount, setAmount] = useState(overdue > 0 ? (overdue / 100).toFixed(2) : "");
  const fmt = (cents: number) => money(cents / 100, locale, currency);
  const cents = toCents(Number(amount.replace(",", ".")) || 0);
  const plan = allocateOldestFirst(cents, claims);
  const byId = new Map(plan.allocations.map((a) => [a.chargeId, a.cents]));

  return (
    <CrudDialog
      trigger={
        <Button size="sm">
          <Wallet className="size-4" />
          {t("leasePayment.record")}
        </Button>
      }
      title={title}
      action={recordLeasePayment}
      submitLabel={t("leasePayment.book")}
    >
      <input type="hidden" name="leaseId" value={leaseId} />
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="amount">{t("fields.amount")}</Label>
          <Input id="amount" name="amount" type="number" step="0.01" min="0.01" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <TextField name="date" label={t("fields.date")} type="date" defaultValue={today} />
      </div>
      <fieldset className="min-w-0 space-y-1 rounded-lg border p-2">
        <legend className="px-1 text-sm font-medium">{t("leasePayment.allocation")}</legend>
        {claims.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("leasePayment.noClaims")}</p>
        ) : (
          <ul className="max-h-48 space-y-1 overflow-y-auto text-sm" data-testid="allocation">
            {claims.map((c) => {
              const got = byId.get(c.id) ?? 0;
              return (
                <li key={c.id} className={`flex justify-between gap-3 ${got ? "" : "text-muted-foreground"}`}>
                  <span className="min-w-0 break-words">{c.label}</span>
                  <span className="shrink-0 tabular-nums">
                    {fmt(got)} / {fmt(c.openCents)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="flex justify-between gap-3 border-t pt-1 text-sm">
          <span>{t("leasePayment.stillOpen")}</span>
          <span className="tabular-nums">{fmt(total - (cents - plan.restCents))}</span>
        </p>
        {plan.restCents > 0 && (
          <p className="flex justify-between gap-3 text-sm font-medium" role="status">
            <span>{t("leasePayment.overpaid")}</span>
            <span className="tabular-nums">{fmt(plan.restCents)}</span>
          </p>
        )}
        <p className="text-xs text-muted-foreground">{plan.restCents > 0 ? t("leasePayment.overpaidHint") : t("leasePayment.hint")}</p>
      </fieldset>
      <SelectField name="accountId" label={t("finances.account")} options={[{ value: "", label: t("common.none") }, ...accounts]} />
      <TextField name="reference" label={t("finances.reference")} required={false} />
    </CrudDialog>
  );
}
