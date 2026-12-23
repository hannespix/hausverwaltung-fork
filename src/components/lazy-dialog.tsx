"use client";

import { createContext, useState, useTransition, type ReactElement, type ReactNode } from "react";
import { Loader2, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Gesetzt, wenn ein CrudDialog über <LazyDialog> geladen wurde: gleich offen, ohne eigenen Auslöser. */
export const LazyDialogContext = createContext<{ onClosed: () => void } | null>(null);

/** Server Action, die den fertigen Dialog für einen Datensatz liefert (server/actions/dialogs). null = nicht gefunden. */
export type LoadDialog = (id: string) => Promise<ReactNode>;

/**
 * Dialog erst beim Öffnen vom Server holen. In langen Listen steht je Zeile nur dieser Knopf; Auswahllisten und
 * Felder kommen einmal, wenn sie gebraucht werden, und sind dann auf dem aktuellen Stand.
 */
export function LazyDialog({ load, id = "", trigger }: { load: LoadDialog; id?: string; trigger?: { label: string; icon?: ReactElement; text?: boolean; variant?: "outline"; count?: number } }) {
  const t = useTranslations();
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [pending, start] = useTransition();
  const label = trigger?.label ?? t("common.edit");
  // Knopf während des Ladens nicht sperren (disabled): sonst geht der Fokus verloren
  const open = () =>
    !pending &&
    start(async () => {
      try {
        const node = await load(id);
        if (node) setDialog(node);
        else toast.error(t("lazyDialog.notFound"));
      } catch {
        toast.error(t("lazyDialog.loadFailed"));
      }
    });
  const icon = pending ? <Loader2 className="size-4 animate-spin" /> : (trigger?.icon ?? <Pencil className="size-4" />);
  return (
    <>
      {trigger?.text ? (
        <Button size="sm" variant={trigger.variant} onClick={open} aria-busy={pending}>
          {icon}
          {label}
        </Button>
      ) : (
        <Button variant="ghost" size={trigger?.count ? "sm" : "icon"} onClick={open} aria-busy={pending} aria-label={label} title={label}>
          {icon}
          {!!trigger?.count && <span className="text-xs tabular-nums">{trigger.count}</span>}
        </Button>
      )}
      {dialog && <LazyDialogContext.Provider value={{ onClosed: () => setDialog(null) }}>{dialog}</LazyDialogContext.Provider>}
    </>
  );
}
