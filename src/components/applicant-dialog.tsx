import { Pencil, Plus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { CrudDialog } from "@/components/crud-dialog";
import { SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { saveApplicant } from "@/server/actions/applicants";

export type ApplicantData = { id?: string; firstName: string; lastName: string; email: string | null; phone: string | null; persons: number | null; netIncome: number | null; moveIn: string | null; documentsOk: boolean; message: string | null };

/** Bewerbung anlegen oder ändern; units nur, wenn die Wohnung noch gewählt werden muss (aus einer E-Mail). */
export async function ApplicantDialog({ unitId, units, inboundEmailId, applicant: a, trigger }: { unitId?: string; units?: { value: string; label: string }[]; inboundEmailId?: string; applicant?: ApplicantData; trigger?: React.ReactElement }) {
  const t = await getTranslations();
  const edit = !!a?.id;
  return (
    <CrudDialog
      title={t(edit ? "applicant.edit" : "applicant.new")} action={saveApplicant}
      trigger={trigger ?? (edit ? <Button variant="ghost" size="icon" aria-label={t("common.edit")} title={t("common.edit")}><Pencil className="size-4" /></Button> : <Button size="sm"><Plus className="size-4" />{t("applicant.new")}</Button>)}
    >
      {edit && <input type="hidden" name="id" value={a.id} />}
      {inboundEmailId && <input type="hidden" name="inboundEmailId" value={inboundEmailId} />}
      {units ? <SelectField name="unitId" label={t("ticket.unit")} options={units} /> : unitId && <input type="hidden" name="unitId" value={unitId} />}
      <TextAreaField name="message" label={t("applicant.message")} rows={4} defaultValue={a?.message ?? undefined} />
      {!a && <p className="-mt-2 text-xs text-muted-foreground">{t("applicant.messageHint")}</p>}
      <div className="grid grid-cols-2 gap-3">
        <TextField name="firstName" label={t("applicant.firstName")} required={false} defaultValue={a?.firstName} />
        <TextField name="lastName" label={t("applicant.lastName")} required={false} defaultValue={a?.lastName} />
        <TextField name="email" label={t("applicant.email")} type="email" required={false} defaultValue={a?.email ?? undefined} />
        <TextField name="phone" label={t("applicant.phone")} required={false} defaultValue={a?.phone ?? undefined} />
        <TextField name="persons" label={t("applicant.persons")} type="number" required={false} defaultValue={a?.persons ?? undefined} />
        <TextField name="netIncome" label={t("applicant.income")} required={false} defaultValue={a?.netIncome != null ? a.netIncome.toFixed(2).replace(".", ",") : undefined} />
        <TextField name="moveIn" label={t("applicant.moveIn")} type="date" required={false} defaultValue={a?.moveIn ?? undefined} />
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="documentsOk" defaultChecked={a?.documentsOk} className="size-4" />{t("applicant.documentsOk")}</label>
    </CrudDialog>
  );
}
