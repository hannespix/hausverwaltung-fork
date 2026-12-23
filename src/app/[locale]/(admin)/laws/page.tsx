import { ExternalLink } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { requireStaff, roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { LAW_STAND } from "@/lib/law-changes";
import { loadLaws } from "@/server/insights";
import { byName } from "@/lib/utils";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHead } from "@/components/page-head";
import { toggleLaw } from "@/server/actions/planning";

// Rechtsänderungen, dem Bestand zugeordnet und je Objekt abhakbar
export default async function LawsPage() {
  const user = await requireStaff();
  const canWrite = roleAllows(user.role, WRITE_ROLES);
  const t = await getTranslations();
  const df = await getDateLocale(await getLocale());
  const laws = await loadLaws(user.tenantId);
  return (
    <div className="space-y-6">
      <PageHead title={t("law.title")} subtitle={t("law.subtitle", { date: date(LAW_STAND, df) })} />
      <div className="space-y-4">
        {laws.map((l) => (
          <Card key={l.key} id={l.key} className={l.open ? "" : "opacity-75"}>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
              <div className="min-w-0">
                <CardTitle className="text-base">{t(`law.${l.key}.title`)}</CardTitle>
                <p className="text-sm text-muted-foreground">{l.norm}{l.from ? ` · ${t(l.state === "INKRAFT" && l.from > new Date().toISOString().slice(0, 10) ? "law.until" : "law.from", { date: date(l.from, df) })}` : ""} · {t(`law.state.${l.state}`)}</p>
              </div>
              <Badge variant={l.open ? "destructive" : "outline"}>{l.open ? t("law.open", { count: l.open }) : l.properties.length ? t("law.done") : t("law.notAffected")}</Badge>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p>{t(`law.${l.key}.text`)}</p>
              <p><span className="font-medium">{t("law.todo")}:</span> {t(`law.${l.key}.todo`)}</p>
              <div className="flex flex-wrap gap-2">
                {l.href && l.open > 0 && <Button size="sm" variant="outline" render={<Link href={l.href} />}>{t("law.goto")}</Button>}
                <Button size="sm" variant="ghost" render={<a href={l.url} target="_blank" rel="noreferrer" />}><ExternalLink className="size-4" />{t("law.source")}</Button>
              </div>
              {l.properties.length > 0 && (
                <details open={l.open > 0 && l.properties.length <= 6}>
                  <summary className="cursor-pointer text-muted-foreground">{t("law.properties", { count: l.properties.length })}</summary>
                  <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                    {[...l.properties].sort(byName).map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5">
                        <Link href={`/properties/${p.id}`} className={`min-w-0 truncate hover:underline ${p.done ? "text-muted-foreground line-through" : ""}`}>{p.name}</Link>
                        {canWrite && <form action={toggleLaw}><input type="hidden" name="propertyId" value={p.id} /><input type="hidden" name="lawKey" value={l.key} /><Button type="submit" size="sm" variant="ghost">{t(p.done ? "law.reopen" : "law.markDone")}</Button></form>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t("law.disclaimer")}</p>
    </div>
  );
}
