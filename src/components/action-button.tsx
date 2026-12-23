"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { outboxToast } from "@/components/outbox-toast";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/lib/schemas";

type State = ActionState & { href?: string; warn?: string };
type Action = (prev: State, fd: FormData) => Promise<State>;

/** Formular mit Rückmeldung: Fehler bleibt stehen, Erfolg meldet ein Toast, href führt weiter. */
export function ActionForm({ action, children, className, warnText }: { action: Action; children: (pending: boolean) => React.ReactNode; className?: string; warnText?: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [state, run, pending] = useActionState<State, FormData>(async (prev, fd) => {
    try {
      return await action(prev, fd);
    } catch (e) {
      if (e && typeof e === "object" && String((e as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
      return { error: t("common.actionFailed") };
    }
  }, {});
  const seen = useRef<State>(state);
  useEffect(() => {
    if (seen.current === state) return;
    seen.current = state;
    if (state.warn && warnText) toast.warning(warnText);
    if (state.href) router.push(state.href);
    else if (state.ok) {
      outboxToast((k) => t(k as never), state.notice, t("common.saved"));
      router.refresh();
    }
  }, [state, router, t, warnText]);
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => run(fd));
      }}
    >
      {children(pending || !!state.href)}
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
    </form>
  );
}

/** Ein Knopf, der eine Aktion mit festen Werten auslöst. */
export function ActionButton({ action, fields, children, warnText, className, ...button }: { action: Action; fields: Record<string, string>; children: React.ReactNode; warnText?: string } & Pick<React.ComponentProps<typeof Button>, "variant" | "size" | "className">) {
  return (
    <ActionForm action={action} warnText={warnText} className="inline-flex flex-col gap-1">
      {(pending) => (
        <>
          {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <Button type="submit" disabled={pending} className={className} {...button}>{children}</Button>
        </>
      )}
    </ActionForm>
  );
}
