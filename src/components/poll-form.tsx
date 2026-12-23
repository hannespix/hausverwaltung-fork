"use client";

import { useState } from "react";
import { CalendarPlus, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CrudDialog } from "@/components/crud-dialog";
import { TextAreaField, TextField } from "@/components/form-fields";
import { POLL_ROLES } from "@/lib/poll";
import { createPoll } from "@/server/actions/polls";

export type PollPerson = { name: string; role: (typeof POLL_ROLES)[number]; email: string; personId?: string; required: boolean };
const SELECT = "h-9 rounded-lg border border-input bg-transparent px-2 text-sm dark:bg-input/30";

export function PollDialog({ slots, people, ticketId, title, location }: { slots: string[]; people: PollPerson[]; ticketId?: string; title?: string; location?: string }) {
  const t = useTranslations();
  return (
    <CrudDialog title={t("poll.new")} submitLabel={t("poll.create")} action={createPoll} trigger={<Button size="sm" variant={ticketId ? "outline" : "default"}><CalendarPlus className="size-4" />{t("poll.new")}</Button>}>
      {ticketId && <input type="hidden" name="ticketId" value={ticketId} />}
      <TextField name="title" label={t("poll.subject")} defaultValue={title} />
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <TextField name="location" label={t("poll.location")} required={false} defaultValue={location} />
        <TextField name="durationMin" label={t("poll.minutes")} type="number" defaultValue={60} />
      </div>
      <Slots initial={slots} />
      <People initial={people} />
      <TextAreaField name="note" label={t("poll.note")} rows={2} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="send" defaultChecked className="size-4" />
        {t("poll.send")}
      </label>
    </CrudDialog>
  );
}

function Slots({ initial }: { initial: string[] }) {
  const t = useTranslations();
  const [list, setList] = useState(initial.map((v, id) => ({ id, v })));
  return (
    <fieldset className="space-y-2">
      <Label>{t("poll.slots")}</Label>
      {list.map((s) => (
        <div key={s.id} className="flex gap-2">
          <Input type="datetime-local" name="slot" defaultValue={s.v} aria-label={t("poll.slots")} />
          <Button type="button" variant="ghost" size="icon" aria-label={t("common.delete")} onClick={() => setList(list.filter((x) => x.id !== s.id))}><X className="size-4" /></Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => setList([...list, { id: Math.max(-1, ...list.map((x) => x.id)) + 1, v: "" }])}><Plus className="size-4" />{t("poll.addSlot")}</Button>
    </fieldset>
  );
}

function People({ initial }: { initial: PollPerson[] }) {
  const t = useTranslations();
  const empty: PollPerson = { name: "", role: "SONSTIGE", email: "", required: true };
  const [list, setList] = useState(initial.length ? initial : [empty]);
  const set = (i: number, c: Partial<PollPerson>) => setList(list.map((p, j) => (j === i ? { ...p, ...c } : p)));
  return (
    <fieldset className="space-y-2">
      <Label>{t("poll.people")}</Label>
      <input type="hidden" name="participants" value={JSON.stringify(list.filter((p) => p.name.trim()))} />
      {list.map((p, i) => (
        <div key={i} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border p-2">
          <Input value={p.name} placeholder={t("poll.name")} aria-label={t("poll.name")} onChange={(e) => set(i, { name: e.target.value, personId: undefined })} />
          <Button type="button" variant="ghost" size="icon" aria-label={t("common.delete")} onClick={() => setList(list.filter((_, j) => j !== i))}><X className="size-4" /></Button>
          <Input type="email" className="col-span-2" value={p.email} placeholder={t("poll.email")} aria-label={t("poll.email")} onChange={(e) => set(i, { email: e.target.value })} />
          <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
            <select className={SELECT} value={p.role} aria-label={t("poll.role")} onChange={(e) => set(i, { role: e.target.value as PollPerson["role"] })}>
              {POLL_ROLES.map((r) => <option key={r} value={r}>{t(`poll.roles.${r}`)}</option>)}
            </select>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4" checked={p.required} onChange={(e) => set(i, { required: e.target.checked })} />
              {t("poll.required")}
            </label>
          </div>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => setList([...list, empty])}><Plus className="size-4" />{t("poll.addPerson")}</Button>
    </fieldset>
  );
}
