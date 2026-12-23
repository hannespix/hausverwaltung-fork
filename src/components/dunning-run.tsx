"use client";

import { createContext, useActionState, useContext, useMemo, useState, startTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Bell, Printer } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ShippingFields, type ProviderInfo } from "@/components/letter-dialogs";
import { dunSelected, type BulkDunningState } from "@/server/actions/dunning-run";
import { money } from "@/lib/format";

/** Mahnbarer Vertrag im aktuellen Filter mit überfälligem Betrag in Cent. */
export type Debtor = { id: string; cents: number };

const SelectionCtx = createContext<{ selected: Set<string>; toggle: (id: string, on: boolean) => void } | null>(null);
const noop = () => {};

/**
 * Auswahl für die Sammelmahnung. Der Zustand liegt außerhalb der Tabelle und bleibt deshalb beim Blättern und
 * Suchen erhalten; `ready` sind alle jetzt mahnbaren Verträge des Filters, nicht nur die der Seite.
 */
export function DunningSelection({ ready, all, providers, currency, children }: { ready: string[]; all: Debtor[]; providers: ProviderInfo[]; currency: string; children: ReactNode }) {
  const t = useTranslations("dunningRun");
  const locale = useLocale();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const amounts = useMemo(() => new Map(all.map((d) => [d.id, d.cents])), [all]);
  // Nach einem Mahnlauf oder einer Zahlung sind Verträge nicht mehr mahnbar: nur noch vorhandene zählen
  const selected = useMemo(() => new Set([...picked].filter((id) => amounts.has(id))), [picked, amounts]);
  const toggle = (id: string, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const sum = [...selected].reduce((s, id) => s + (amounts.get(id) ?? 0), 0) / 100;
  return (
    <SelectionCtx.Provider value={{ selected, toggle }}>
      <div className="flex flex-wrap items-center gap-2 border-b p-2" data-testid="dunning-toolbar">
        <Button variant="outline" size="sm" disabled={ready.length === 0} onClick={() => setPicked(new Set([...selected, ...ready]))}>
          {t("selectAll", { count: ready.length })}
        </Button>
        {selected.size > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
            {t("clear")}
          </Button>
        )}
        <span className="text-sm text-muted-foreground" aria-live="polite">
          {selected.size > 0 && t("selected", { count: selected.size, sum: money(sum, locale, currency) })}
        </span>
        <span className="ml-auto">
          <RunDialog ids={[...selected]} providers={providers} onDone={() => setPicked(new Set())} />
        </span>
      </div>
      {children}
    </SelectionCtx.Provider>
  );
}

export function DebtorCheckbox({ id, name, disabled }: { id: string; name: string; disabled: boolean }) {
  const t = useTranslations("dunningRun");
  const ctx = useContext(SelectionCtx);
  return (
    // Die Fläche ums Kästchen gehört mit dazu, damit es sich am Handy gut treffen lässt
    <label className="-m-2 inline-flex p-2 max-sm:p-3">
      <input
        type="checkbox"
        className="size-4"
        disabled={disabled}
        checked={!!ctx?.selected.has(id)}
        onChange={(e) => ctx?.toggle(id, e.target.checked)}
        aria-label={t("select", { name })}
      />
    </label>
  );
}

function RunDialog({ ids, providers, onDone }: { ids: string[]; providers: ProviderInfo[]; onDone: () => void }) {
  const t = useTranslations("dunningRun");
  const to = useTranslations("outbox");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<BulkDunningState, FormData | null>(async (_prev, fd) => {
    if (!fd) return {};
    try {
      const r = await dunSelected({}, fd);
      if (r.error) toast.error(r.error);
      else router.refresh();
      return r;
    } catch {
      toast.error(t("failed"));
      return { error: t("failed") };
    }
  }, {});
  const result = state.result;
  const change = (v: boolean) => {
    if (pending) return; // laufenden Mahnlauf nicht wegklicken: das Ergebnis soll sichtbar bleiben
    setOpen(v);
    if (v) startTransition(() => action(null));
    else if (result) onDone();
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger render={<Button size="sm" disabled={ids.length === 0} />}>
        <Bell className="size-4" /> {t("run")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{result ? t("done", { count: result.dunned }) : t("dialogTitle", { count: ids.length })}</DialogTitle>
          {!result && <DialogDescription>{t("dialogHint")}</DialogDescription>}
        </DialogHeader>
        {result ? (
          <div className="space-y-3 text-sm" data-testid="dunning-result">
            <p>{[result.emails > 0 && t("sentMail", { count: result.emails }), result.letters > 0 && t("sentLetter", { count: result.letters })].filter(Boolean).join(" · ")}</p>
            {/* Versandstand laut Postausgang: eingeplant, Entwurf, gesendet oder fehlgeschlagen */}
            {[...new Set(result.notices)].map((n) => (
              <p key={n} className={n === "failed" ? "text-destructive" : "text-muted-foreground"}>{to(n)}</p>
            ))}
            {result.skipped.length > 0 && (
              <div>
                <p className="font-medium">{t("skipped")} ({result.skipped.length})</p>
                <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-muted-foreground">
                  {result.skipped.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={() => change(false)}>{t("close")}</Button>
              {(result.emails > 0 || result.letters > 0) && (
                <Button variant="outline" render={<Link href={result.emails > 0 ? "/communication?box=out" : "/communication?box=letters"} />}>{t("outbox")}</Button>
              )}
              {result.printDocumentId && (
                <Button render={<a href={`/api/documents/${result.printDocumentId}?inline=1`} target="_blank" rel="noopener noreferrer" />}>
                  <Printer className="size-4" /> {t("print")}
                </Button>
              )}
            </DialogFooter>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              for (const id of ids) fd.append("leaseId", id);
              startTransition(() => action(fd));
            }}
          >
            <fieldset className="space-y-1">
              <legend className="pb-1 text-sm font-medium">{t("channel")}</legend>
              {(["EMAIL", "LETTER"] as const).map((c) => (
                <label key={c} className="flex min-h-8 items-center gap-2 text-sm max-sm:min-h-10">
                  <input type="radio" name="channel" value={c} defaultChecked={c === "EMAIL"} className="size-4" />
                  {t(c === "EMAIL" ? "channelMail" : "channelLetter")}
                </label>
              ))}
            </fieldset>
            {providers.length > 0 ? <ShippingFields providers={providers} allowNone onProvider={noop} /> : <p className="text-xs text-muted-foreground">{t("printHint")}</p>}
            {state.error && <p className="text-sm text-destructive">{state.error}</p>}
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={pending} onClick={() => change(false)}>{t("cancel")}</Button>
              <Button type="submit" disabled={pending}>{t("run")}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
