"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { TextAreaField } from "@/components/form-fields";
import { answerPoll } from "@/server/actions/polls";
import type { ActionState } from "@/lib/schemas";

export function PollAnswer({ token, name, answered, comment, slots }: { token: string; name: string; answered: boolean; comment: string; slots: { id: string; label: string; yes: boolean }[] }) {
  const t = useTranslations("pollAnswer");
  const [state, action, pending] = useActionState<ActionState, FormData>(answerPoll, {});
  if (state.ok) return <p role="status" className="rounded-lg border p-4 font-medium">{t("thanks")}</p>;
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <p>{t(answered ? "change" : "question", { name })}</p>
      <div className="space-y-2">
        {slots.map((s) => (
          <label key={s.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 has-checked:border-primary has-checked:bg-primary/5">
            <input type="checkbox" name="slot" value={s.id} defaultChecked={s.yes} className="size-5" />
            {s.label}
          </label>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{t("noneHint")}</p>
      <TextAreaField name="comment" label={t("comment")} defaultValue={comment} rows={3} />
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <Button type="submit" disabled={pending} className="h-11 w-full">{t("submit")}</Button>
    </form>
  );
}
