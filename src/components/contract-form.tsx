"use client";

import { useTranslations } from "next-intl";
import { ActionForm } from "@/components/action-button";
import { Button } from "@/components/ui/button";
import { SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { readContract } from "@/server/actions/contracts";

export function ContractForm({ ai, properties, documents, leaseId }: { ai: boolean; properties: { id: string; name: string }[]; documents: { id: string; name: string }[]; leaseId?: string }) {
  const t = useTranslations();
  const opts = (l: { id: string; name: string }[]) => [{ value: "", label: t("common.none") }, ...l.map((x) => ({ value: x.id, label: x.name }))];
  return (
    <ActionForm action={readContract} warnText={t("capture.aiFailed")} className="space-y-4">
      {(pending) => (
        <>
          {leaseId && <input type="hidden" name="leaseId" value={leaseId} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="file" type="file" label={t("contract.file")} required={false} />
            {documents.length > 0 && <SelectField name="documentId" label={t("contract.document")} options={opts(documents)} />}
            {!leaseId && <SelectField name="propertyId" label={t("ticket.property")} options={opts(properties)} />}
            <TextField name="title" label={t("contract.name")} required={false} />
          </div>
          <details><summary className="cursor-pointer text-sm text-muted-foreground">{t("contract.paste")}</summary><div className="pt-2"><TextAreaField name="text" label={t("contract.text")} rows={8} /></div></details>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={pending}>{t(pending ? "capture.reading" : "contract.read")}</Button>
            {ai && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="useAi" className="size-4" />{t("capture.useAi")}</label>}
          </div>
          {ai && <p className="text-xs text-muted-foreground">{t("capture.aiHint")}</p>}
        </>
      )}
    </ActionForm>
  );
}
