import { ArrowLeft } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";

/** Seitenkopf: Titel, Untertitel, Knöpfe; auf dem Telefon stehen die Knöpfe darunter. */
export function PageHead({ title, subtitle, back, children }: { title: string; subtitle?: React.ReactNode; back?: { href: string; label: string }; children?: React.ReactNode }) {
  return (
    <div className="space-y-1">
      {back && (
        <Button variant="ghost" size="sm" className="-ml-2" render={<Link href={back.href} />}>
          <ArrowLeft className="size-4" />
          {back.label}
        </Button>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
          {subtitle && <div className="text-sm text-muted-foreground">{subtitle}</div>}
        </div>
        {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
      </div>
    </div>
  );
}

/** Kennzahl als Kachel. */
export function Figure({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "bad" | "warn" }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-lg font-semibold tabular-nums sm:text-xl ${tone === "bad" ? "text-destructive" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : ""}`}>{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
