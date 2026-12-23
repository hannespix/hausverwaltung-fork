"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ActionForm } from "@/components/action-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { createInspection, saveInspection } from "@/server/actions/inspections";

export function NewInspection({ properties, inspector }: { properties: { id: string; name: string }[]; inspector: string }) {
  const t = useTranslations();
  return (
    <ActionForm action={createInspection} className="grid items-end gap-3 sm:grid-cols-[1fr_10rem_1fr_auto]">
      {(pending) => (
        <>
          <SelectField name="propertyId" label={t("ticket.property")} options={properties.map((p) => ({ value: p.id, label: p.name }))} />
          <TextField name="date" type="date" label={t("inspection.date")} defaultValue={new Date().toISOString().slice(0, 10)} />
          <TextField name="inspector" label={t("inspection.inspector")} required={false} defaultValue={inspector} />
          <Button type="submit" disabled={pending}>{t("inspection.start")}</Button>
        </>
      )}
    </ActionForm>
  );
}

type Item = { id: string; label: string; rating: string; note: string | null };
const CHOICES = ["OK", "MANGEL", "GEFAHR"] as const;

/** Rundgang auf dem Telefon: je Punkt ein Tipp, Bemerkung nur bei Mangel. */
export function InspectionForm({ id, note, items }: { id: string; note: string; items: Item[] }) {
  const t = useTranslations();
  const [rating, setRating] = useState<Record<string, string>>(Object.fromEntries(items.map((i) => [i.id, i.rating])));
  const val = (i: Item) => rating[i.id] ?? i.rating;
  const done = items.filter((i) => val(i) !== "OFFEN").length;
  return (
    <ActionForm action={saveInspection} className="space-y-4">
      {(pending) => (
        <>
          <input type="hidden" name="id" value={id} />
          <p className="text-sm text-muted-foreground" aria-live="polite">{t("inspection.progress", { done, of: items.length })}</p>
          <Card>
            <CardContent className="divide-y">
              {items.map((i) => (
                <fieldset key={i.id} className="space-y-2 py-3">
                  <legend className="sr-only">{i.label}</legend>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <span aria-hidden className="text-sm font-medium">{i.label}</span>
                    <div className="grid grid-cols-3 gap-1 sm:w-72">
                      {CHOICES.map((c) => (
                        <label key={c} className={`flex min-h-11 cursor-pointer items-center justify-center rounded-lg border px-2 text-sm focus-within:ring-3 focus-within:ring-ring/50 ${val(i) === c ? (c === "OK" ? "border-emerald-600 bg-emerald-600 text-white" : c === "MANGEL" ? "border-amber-500 bg-amber-500 text-black" : "border-destructive bg-destructive text-white") : ""}`}>
                          <input type="radio" className="sr-only" name={`rating-${i.id}`} value={c} checked={val(i) === c} onChange={() => setRating({ ...rating, [i.id]: c })} />
                          {t(`inspection.rating.${c}`)}
                        </label>
                      ))}
                    </div>
                  </div>
                  <Input name={`note-${i.id}`} defaultValue={i.note ?? ""} placeholder={t("inspection.note")} aria-label={`${t("inspection.note")}: ${i.label}`} className={val(i) === "OK" || val(i) === "OFFEN" ? (i.note ? "" : "hidden") : ""} />
                </fieldset>
              ))}
            </CardContent>
          </Card>
          <TextField name="newLabel" label={t("inspection.addItem")} required={false} />
          <TextAreaField name="note" label={t("inspection.overall")} defaultValue={note} rows={3} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="outline" disabled={pending}>{t("inspection.save")}</Button>
            <Button type="submit" name="finish" value="1" disabled={pending}>{t("inspection.finish")}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("inspection.finishHint")}</p>
        </>
      )}
    </ActionForm>
  );
}
