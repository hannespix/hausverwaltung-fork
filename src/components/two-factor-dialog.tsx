"use client";

import { useActionState, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { confirmTwoFactor, disableTwoFactor, startTwoFactor, twoFactorStatus, type TwoFactorState } from "@/server/actions/two-factor";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CodeField } from "@/components/code-field";
import { TextField } from "@/components/form-fields";

export function TwoFactorDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const t = useTranslations("security");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("twoFactor")}</DialogTitle>
        </DialogHeader>
        {/* erst beim Öffnen aufbauen: jedes Öffnen beginnt von vorn */}
        {open && <TwoFactorSteps onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TwoFactorSteps({ onClose }: { onClose: () => void }) {
  const t = useTranslations("security");
  const [status, setStatus] = useState<{ enabled: boolean; recoveryLeft: number } | null>(null);
  const [started, start, starting] = useActionState<TwoFactorState, FormData>(startTwoFactor, {});
  const [confirmed, confirm, confirming] = useActionState<TwoFactorState, FormData>(confirmTwoFactor, {});
  const [disabled, disable, disabling] = useActionState<TwoFactorState, FormData>(disableTwoFactor, {});

  useEffect(() => {
    void twoFactorStatus().then(setStatus);
  }, []);
  useEffect(() => {
    if (!disabled.done) return;
    toast.success(t("disabled"));
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const error = (s: TwoFactorState) => s.error && <p className="text-sm text-destructive" role="alert">{s.error}</p>;

  if (confirmed.recovery) {
    return (
      <div className="space-y-4">
        <p className="text-sm">{t("recoveryIntro")}</p>
        <ul className="grid gap-1 rounded-md border bg-muted/40 p-3 font-mono text-sm sm:grid-cols-2" data-testid="recovery-codes">
          {confirmed.recovery.map((c) => <li key={c}>{c}</li>)}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => navigator.clipboard?.writeText(confirmed.recovery!.join("\n")).then(() => toast.success(t("copied")))}>
            {t("copy")}
          </Button>
          <Button type="button" onClick={onClose}>{t("recoverySaved")}</Button>
        </DialogFooter>
      </div>
    );
  }
  if (started.setup) {
    const { qr, secret, uri } = started.setup;
    return (
      <form action={confirm} className="space-y-4">
        <p className="text-sm">{t("scan")}</p>
        <a href={uri} className="mx-auto block w-fit rounded-md border bg-white p-1" title={t("openApp")}>
          <svg viewBox={`0 0 ${qr.size} ${qr.size}`} className="size-48" shapeRendering="crispEdges" role="img" aria-label={t("qrLabel")}>
            <path d={qr.d} fill="#000" />
          </svg>
        </a>
        <p className="text-xs text-muted-foreground">
          {t("manual")} <span className="block break-all pt-1 font-mono text-sm text-foreground" data-testid="totp-secret">{secret.match(/.{4}/g)!.join(" ")}</span>
        </p>
        <CodeField label={t("code")} />
        {error(confirmed)}
        <DialogFooter><Button type="submit" disabled={confirming}>{t("activate")}</Button></DialogFooter>
      </form>
    );
  }
  if (!status) return <p className="text-sm text-muted-foreground">…</p>;
  if (status.enabled) {
    return (
      <form action={disable} className="space-y-4">
        <p className="text-sm">{t("isEnabled", { count: status.recoveryLeft })}</p>
        <TextField name="password" label={t("password")} type="password" />
        <CodeField label={t("code")} hint={t("codeOrRecovery")} />
        {error(disabled)}
        <DialogFooter><Button type="submit" variant="destructive" disabled={disabling}>{t("disable")}</Button></DialogFooter>
      </form>
    );
  }
  return (
    <form action={start} className="space-y-4">
      <p className="text-sm">{t("intro")}</p>
      <TextField name="password" label={t("password")} type="password" />
      {error(started)}
      <DialogFooter><Button type="submit" disabled={starting}>{t("setUp")}</Button></DialogFooter>
    </form>
  );
}
