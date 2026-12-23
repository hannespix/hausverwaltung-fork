import { Pencil, Plus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { CrudDialog } from "@/components/crud-dialog";
import { SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { saveOffer } from "@/server/actions/offers";

type Offer = { id: string; contractorId: string | null; company: string; amount: number; items: string | null; startDate: Date | null; warrantyYears: number | null; fixedPrice: boolean; note: string | null };

export async function OfferDialog({ ticketId, contractors, offer }: { ticketId: string; contractors: { value: string; label: string }[]; offer?: Offer }) {
  const t = await getTranslations();
  return (
    <CrudDialog
      title={t(offer ? "offer.edit" : "offer.new")} action={saveOffer}
      trigger={offer ? <Button variant="ghost" size="icon" aria-label={t("common.edit")} title={t("common.edit")}><Pencil className="size-4" /></Button> : <Button size="sm" variant="outline"><Plus className="size-4" />{t("offer.new")}</Button>}
    >
      <input type="hidden" name="ticketId" value={ticketId} />
      {offer && <input type="hidden" name="id" value={offer.id} />}
      <div className="space-y-1">
        <TextField name="file" label={t("offer.file")} type="file" required={false} />
        {!offer && <p className="text-xs text-muted-foreground">{t("offer.fileHint")}</p>}
      </div>
      <SelectField name="contractorId" label={t("offer.contractor")} options={[{ value: "", label: t("common.none") }, ...contractors]} defaultValue={offer?.contractorId ?? ""} />
      <div className="grid grid-cols-2 gap-3">
        <TextField name="company" label={t("offer.company")} required={false} defaultValue={offer?.company} />
        <TextField name="amount" label={t("offer.amount")} required={false} defaultValue={offer ? offer.amount.toFixed(2).replace(".", ",") : undefined} />
      </div>
      <TextAreaField name="items" label={t("offer.items")} defaultValue={offer?.items ?? undefined} rows={4} />
      <div className="grid grid-cols-2 gap-3">
        <TextField name="startDate" label={t("offer.start")} type="date" required={false} defaultValue={offer?.startDate?.toISOString().slice(0, 10)} />
        <TextField name="warrantyYears" label={t("offer.warranty")} type="number" required={false} defaultValue={offer?.warrantyYears ?? undefined} />
      </div>
      <SelectField name="priceKind" label={t("offer.priceKind")} options={[{ value: "fixed", label: t("offer.fixed") }, { value: "estimate", label: t("offer.estimate") }]} defaultValue={offer && !offer.fixedPrice ? "estimate" : "fixed"} />
      <TextField name="note" label={t("offer.note")} required={false} defaultValue={offer?.note ?? undefined} />
    </CrudDialog>
  );
}
