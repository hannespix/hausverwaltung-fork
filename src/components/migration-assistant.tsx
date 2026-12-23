"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Check, FileDown, FileSearch, Loader2, ShieldCheck, Upload } from "lucide-react";
import { analyzeMigration, runMigrationAction, type AnalyzedTable, type MigrateState } from "@/server/actions/migrate";
import { DatabaseReader } from "@/components/migration-database";
import { isDatabaseFile } from "@/lib/migrate-firebird";
import type { DbSummary } from "@/lib/migrate-firebird.worker";
import { FIELD_GROUPS, SOURCE_SYSTEMS, type FieldGroup, type Mapping, type MigrateField, type SourceSystem } from "@/lib/migrate-fields";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

// Produktnamen werden nicht übersetzt
export const SYSTEM_NAMES: Record<SourceSystem, string> = {
  domus1000: "Domus 1000", domus4000: "Domus 4000 / ERP", immoware24: "Immoware24", wincasa: "Win-CASA", powerhaus: "Haufe PowerHaus",
  lexware: "Lexware hausverwaltung", hausperfekt: "HausPerfekt", karthago: "Karthago", objego: "objego", immocloud: "immocloud",
  vermietet: "Vermietet.de", wiso: "WISO Vermieter / Hausverwalter", scalara: "SCALARA", impower: "Impower", casavi: "casavi",
  zensus: "Zensus 2022", excel: "Excel / CSV", other: "…",
};
const OWN_HINT: SourceSystem[] = ["domus1000", "domus4000", "immoware24", "wincasa", "casavi", "zensus"];
const GROUPS = Object.keys(FIELD_GROUPS) as FieldGroup[];
const KINDS = ["properties", "units", "persons", "leases", "owners"] as const;

const selectCls = cn(
  "flex h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm shadow-xs",
  "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 outline-none dark:bg-input/30",
);

// wie MAX_IMPORT_ROWS (Server); eine Zeile mehr, damit zu große Tabellen gemeldet statt still gekürzt werden
const ROW_LIMIT = 20_001;
type Table = AnalyzedTable & { kind?: "tenants" | "owners"; links?: string[] };

export function MigrationAssistant({ properties, initialSystem, currency = "EUR" }: { properties: { id: string; name: string }[]; initialSystem?: SourceSystem; currency?: string }) {
  const t = useTranslations("migrate");
  const locale = useLocale();
  const router = useRouter();
  const [system, setSystem] = useState<SourceSystem>(initialSystem ?? "domus1000");
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [tables, setTables] = useState<Table[] | null>(null);
  const [tableIdx, setTableIdx] = useState(0);
  const [mappings, setMappings] = useState<Record<number, Mapping>>({});
  const [propertyId, setPropertyId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<MigrateState | null>(null);
  const [busy, start] = useTransition();
  const [mode, setMode] = useState<"read" | "check" | "run" | null>(null);

  // Firebird-Datenbank: wird im Browser gelesen, hochgeladen wird nur die gewählte Liste
  const [database, setDatabase] = useState<DbSummary | null>(null);
  const reader = useRef<DatabaseReader | null>(null);
  const closeReader = () => {
    reader.current?.close();
    reader.current = null;
    setDatabase(null);
  };
  useEffect(() => () => reader.current?.close(), []);

  const isAccess = /\.(mdb|accdb)$/i.test(file?.name ?? "");
  const table = tables?.find((x) => x.index === tableIdx) ?? null;
  const mapping = table ? (mappings[table.index] ?? table.mapping) : {};

  function form(extra: Record<string, string> = {}) {
    const fd = new FormData();
    if (file) fd.set("file", file);
    if (password) fd.set("password", password);
    for (const [k, v] of Object.entries(extra)) fd.set(k, v);
    return fd;
  }

  async function readDatabase(f: File) {
    reader.current = new DatabaseReader();
    const res = await reader.current.open(f);
    if ("error" in res) {
      closeReader();
      setTables(null);
      setError(t(`dbError.${res.error}`));
      return;
    }
    setDatabase(res);
    setTables(res.tables.map((x, index) => ({ ...x, index })));
    setMappings({});
    setTableIdx(0);
    if (!res.tables.length) setError(t("dbError.empty"));
  }

  function read() {
    setMode("read");
    setError(null);
    setOutcome(null);
    closeReader();
    start(async () => {
      if (file && isDatabaseFile(file.name, new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) return readDatabase(file);
      const res = await analyzeMigration(form());
      setTables(res.tables ?? null);
      setMappings({});
      setTableIdx(res.tables?.[0]?.index ?? 0);
      setError(res.error ?? null);
    });
  }

  function run(dryRun: boolean) {
    if (!table) return;
    setMode(dryRun ? "check" : "run");
    setError(null);
    start(async () => {
      const fd = form({ table: String(table.index), mapping: JSON.stringify(mapping), propertyId, system, dryRun: dryRun ? "1" : "0" });
      if (reader.current) {
        const csv = await reader.current.csv(table.index, ROW_LIMIT);
        if (csv === null) return setError(t("dbError.damaged"));
        fd.set("file", new File([csv], `${table.name}.csv`, { type: "text/csv" }));
        fd.set("table", "0");
      }
      const res = await runMigrationAction(fd);
      setOutcome(res.error ? null : res);
      setError(res.error ?? null);
      if (!res.error && !dryRun) {
        toast.success(t("done"));
        router.refresh();
      }
    });
  }

  function saveStructure() {
    if (!database) return;
    const url = URL.createObjectURL(new Blob([database.structure], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "datenbank-aufbau.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  const setField = (field: MigrateField, value: string) => {
    if (!table) return;
    const next = { ...mapping };
    if (value === "") delete next[field];
    else next[field] = Number(value);
    setMappings((m) => ({ ...m, [table.index]: next }));
    setOutcome(null);
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("step1")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {SOURCE_SYSTEMS.map((s) => (
              <Button key={s} type="button" size="sm" variant={system === s ? "default" : "outline"} aria-pressed={system === s} onClick={() => setSystem(s)} data-testid={`migrate-system-${s}`}>
                {s === "other" ? "Andere / Other" : SYSTEM_NAMES[s]}
              </Button>
            ))}
          </div>
          <p className="whitespace-pre-line text-sm text-muted-foreground">{t(`system.${OWN_HINT.includes(system) ? system : "generic"}`)}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("step2")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="migrate-file">{t("file")}</Label>
              <Input
                id="migrate-file"
                type="file"
                accept=".csv,.txt,.tsv,.xlsx,.mdb,.accdb,.fdb,.gdb,.fbk,.zip,.wincasa"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  closeReader();
                  setTables(null);
                  setOutcome(null);
                  setError(null);
                }}
              />
            </div>
            {isAccess && (
              <div className="space-y-2">
                <Label htmlFor="migrate-password">{t("password")}</Label>
                <Input id="migrate-password" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
            )}
          </div>
          <Button type="button" onClick={read} disabled={!file || busy} data-testid="migrate-read">
            {busy && mode === "read" ? <Loader2 className="size-4 animate-spin" /> : <FileSearch className="size-4" />}
            {busy && mode === "read" ? t("reading") : t("read")}
          </Button>
          {error && !tables && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </CardContent>
      </Card>

      {database && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm" data-testid="migrate-database">
          <ShieldCheck className="size-5 shrink-0 text-primary" />
          <p className="min-w-0 flex-1 basis-64">
            <span className="font-medium">{t("dbFound", { version: database.version, count: database.tables.filter((x) => !x.kind).length })}</span> {t("dbLocal")}
            {database.damaged > 0 && <span className="block text-destructive">{t("dbDamaged", { count: database.damaged })}</span>}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={saveStructure} title={t("structureHint")}>
            <FileDown className="size-4" />
            {t("structure")}
          </Button>
        </div>
      )}

      {tables && table && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("step3")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              {tables.length > 1 && (
                <div className="space-y-2">
                  <Label htmlFor="migrate-table">{t("table")}</Label>
                  <select
                    id="migrate-table"
                    className={selectCls}
                    value={tableIdx}
                    onChange={(e) => {
                      setTableIdx(Number(e.target.value));
                      setOutcome(null);
                      setError(null);
                    }}
                  >
                    {tables.map((x) => (
                      <option key={x.index} value={x.index}>{t("tableRows", { name: x.kind ? t(`joined.${x.kind}`) : x.name, count: x.rowCount })}</option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    {table.kind ? t("joinedHint", { links: (table.links ?? []).join(", ") }) : t("tablesFound", { count: tables.filter((x) => !x.kind).length })}
                  </p>
                </div>
              )}
              {properties.length > 0 && (
                <div className="space-y-2">
                  <Label htmlFor="migrate-property">{t("targetProperty")}</Label>
                  <select id="migrate-property" className={selectCls} value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
                    <option value="">{t("targetFromFile")}</option>
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <p className="text-sm text-muted-foreground">{t("mappingHint")}</p>
            <div className="grid gap-6 lg:grid-cols-2">
              {GROUPS.map((g) => (
                <fieldset key={g} className="space-y-2 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-medium">{t(`group.${g}`)}</legend>
                  {FIELD_GROUPS[g].map((f) => (
                    <div key={f} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-2">
                      <Label htmlFor={`map-${f}`} className="text-xs font-normal">{t(`field.${f}`)}</Label>
                      <select id={`map-${f}`} className={cn(selectCls, "h-8 text-xs", mapping[f] === undefined && "text-muted-foreground")} value={mapping[f] ?? ""} onChange={(e) => setField(f, e.target.value)}>
                        <option value="">{t("notMapped")}</option>
                        {table.header.map((h, i) => {
                          const sample = table.sample.map((r) => r[i]).find(Boolean);
                          return (
                            <option key={i} value={i}>
                              {h || `#${i + 1}`}{sample ? ` (${t("example", { value: sample.slice(0, 30) })})` : ""}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  ))}
                </fieldset>
              ))}
            </div>

            <details>
              <summary className="cursor-pointer text-sm text-muted-foreground">{t("preview")}</summary>
              <div className="mt-2 overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      {table.header.map((h, i) => (
                        <th key={i} className="whitespace-nowrap px-2 py-1 text-left font-medium">{h || `#${i + 1}`}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.sample.map((r, ri) => (
                      <tr key={ri} className="border-b last:border-0">
                        {table.header.map((_, i) => (
                          <td key={i} className="whitespace-nowrap px-2 py-1">{r[i] ?? ""}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={() => run(true)} disabled={busy} data-testid="migrate-check">
                {busy && mode === "check" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                {t("check")}
              </Button>
              <Button type="button" onClick={() => run(false)} disabled={busy} data-testid="migrate-run">
                {busy && mode === "run" ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                {busy && mode === "run" ? t("running") : t("run")}
              </Button>
              <span className="text-xs text-muted-foreground">{t("again")}</span>
            </div>

            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

            {outcome?.result && (
              <div className="space-y-3 rounded-lg border p-4" role="status" data-testid="migrate-result">
                <p className="text-sm font-medium">
                  {outcome.dryRun ? t("dryRunDone") : t("done")} <span className="font-normal text-muted-foreground">{t("rowsRead", { count: outcome.result.rows })}</span>
                </p>
                <table className="text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="pr-6 font-normal" />
                      <th className="pr-6 text-right font-normal">{t("created")}</th>
                      <th className="text-right font-normal">{t("existing")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {KINDS.map((k) => (
                      <tr key={k}>
                        <td className="pr-6">{t(`kind.${k}`)}</td>
                        <td className="pr-6 text-right font-medium tabular-nums" data-testid={`migrate-created-${k}`}>{outcome.result!.created[k]}</td>
                        <td className="text-right tabular-nums text-muted-foreground">{outcome.result!.existing[k]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(outcome.result.sums.activeLeases > 0 || outcome.result.sums.area > 0) && (
                  <p className="text-sm" data-testid="migrate-sums">
                    <span className="font-medium">{t("sums")}</span>{" "}
                    {t("sumsText", {
                      leases: outcome.result.sums.activeLeases,
                      rent: money(outcome.result.sums.rentCold, locale, currency),
                      prepay: money(outcome.result.sums.prepay, locale, currency),
                      area: Math.round(outcome.result.sums.area * 100) / 100,
                    })}
                  </p>
                )}
                {outcome.result.issues.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-sm font-medium">{t("issuesTitle", { count: outcome.result.issues.length })}</p>
                    <ul className="max-h-64 space-y-0.5 overflow-y-auto text-xs text-muted-foreground">
                      {outcome.result.issues.slice(0, 200).map((it, i) => (
                        <li key={i}>
                          {t("issueRow", { row: it.row })}: {t(`issue.${it.code}`, { value: it.value ?? "", field: it.field ? t(`field.${it.field}`) : "" })}
                        </li>
                      ))}
                      {outcome.result.issues.length > 200 && <li>{t("moreIssues", { count: outcome.result.issues.length - 200 })}</li>}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
