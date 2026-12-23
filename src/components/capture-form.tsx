"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ActionForm } from "@/components/action-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { analyseCapture, saveCapture, type CaptureState } from "@/server/actions/capture";

type Recognition = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null; onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null };
type Props = { ai: boolean; properties: { id: string; name: string }[]; units: { id: string; label: string; propertyId: string }[] };
const SELECT = "h-9 w-full rounded-lg border border-input bg-transparent px-3 text-sm dark:bg-input/30";

export function CaptureForm({ ai, properties, units }: Props) {
  const t = useTranslations();
  const locale = useLocale();
  const [text, setText] = useState("");
  const [state, analyse, pending] = useActionState<CaptureState, FormData>(analyseCapture, {});
  const [supported, setSupported] = useState(false);
  const [live, setLive] = useState(false);
  const [micError, setMicError] = useState(false);
  const rec = useRef<Recognition | null>(null);
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    // erst im Browser bekannt, ob Diktieren geht
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(!!(w.SpeechRecognition ?? w.webkitSpeechRecognition));
    return () => rec.current?.stop();
  }, []);

  function toggle() {
    if (live) return rec.current?.stop();
    const w = window as unknown as Record<string, new () => Recognition>;
    const r = new (w.SpeechRecognition ?? w.webkitSpeechRecognition)();
    r.lang = locale === "de" ? "de-DE" : locale;
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e) => {
      let add = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) add += e.results[i][0].transcript.trim() + ". ";
      if (add) setText((s) => (s ? `${s.trimEnd()} ${add}` : add));
    };
    r.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") setMicError(true); };
    r.onend = () => setLive(false);
    rec.current = r;
    setMicError(false);
    try { r.start(); setLive(true); } catch { setMicError(true); }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardContent>
          <form action={analyse} className="space-y-3">
            <Label htmlFor="text">{t("capture.text")}</Label>
            <textarea id="text" name="text" value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder={t("capture.placeholder")} className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30" />
            <div className="flex flex-wrap items-center gap-3">
              {supported && (
                <Button type="button" variant={live ? "destructive" : "outline"} onClick={toggle} aria-pressed={live}>
                  {live ? <Square className="size-4" /> : <Mic className="size-4" />}{t(live ? "capture.stop" : "capture.dictate")}
                </Button>
              )}
              <Button type="submit" disabled={pending || text.trim().length < 5}>{t(pending ? "capture.reading" : "capture.analyse")}</Button>
              {ai && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="useAi" className="size-4" />{t("capture.useAi")}</label>}
            </div>
            {supported && <p className="text-xs text-muted-foreground">{t("capture.micHint")}</p>}
            {ai && <p className="text-xs text-muted-foreground">{t("capture.aiHint")}</p>}
            {micError && <p role="alert" className="text-sm text-destructive">{t("capture.micError")}</p>}
            {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
          </form>
        </CardContent>
      </Card>
      {state.result && <Result key={JSON.stringify(state.result)} r={state.result} properties={properties} units={units} />}
    </div>
  );
}

function Result({ r, properties, units }: { r: NonNullable<CaptureState["result"]> } & Omit<Props, "ai">) {
  const t = useTranslations();
  const [property, setProperty] = useState(r.propertyId);
  const [unit, setUnit] = useState(r.unitId);
  const [extra, setExtra] = useState(0);
  const rows = [...r.tasks, ...Array.from({ length: extra }, () => ({ title: "", due: "" }))];
  const opts = (ns: string, keys: string[]) => keys.map((k) => ({ value: k, label: t(`${ns}.${k}` as never) }));
  return (
    <Card>
      <CardContent>
        <ActionForm action={saveCapture} className="space-y-4">
          {(pending) => (
            <>
              <p className="text-sm text-muted-foreground">{t(r.failed ? "capture.aiFailed" : r.source === "KI" ? "capture.byAi" : "capture.byRules")}</p>
              <TextField name="title" label={t("capture.subject")} defaultValue={r.title} />
              <TextAreaField name="summary" label={t("capture.summary")} defaultValue={r.summary} rows={6} />
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField name="category" label={t("tickets.category")} defaultValue={r.category} options={opts("ticketCategory", ["STOERUNG", "SCHADEN", "WARTUNG", "RECHNUNG", "VERTRAG", "SONSTIGES"])} />
                <SelectField name="priority" label={t("tickets.priority")} defaultValue={r.priority} options={opts("ticketPriority", ["NIEDRIG", "MITTEL", "HOCH"])} />
                <div className="space-y-2">
                  <Label htmlFor="propertyId">{t("ticket.property")}</Label>
                  <select id="propertyId" name="propertyId" className={SELECT} value={property} onChange={(e) => { setProperty(e.target.value); setUnit(""); }}>
                    <option value="">{t("common.none")}</option>
                    {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="unitId">{t("ticket.unit")}</Label>
                  <select id="unitId" name="unitId" className={SELECT} value={unit} disabled={!property} onChange={(e) => setUnit(e.target.value)}>
                    <option value="">{t("common.none")}</option>
                    {units.filter((u) => u.propertyId === property).map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
                  </select>
                </div>
              </div>
              {r.contact && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="personId" value={r.contact.id} defaultChecked className="size-4" />{t("capture.contact", { name: r.contact.name })}</label>}
              <fieldset className="space-y-2">
                <Label>{t("capture.tasks")}</Label>
                {rows.map((x, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <input type="checkbox" name="task" value={i} defaultChecked className="size-4" aria-label={t("capture.takeTask")} />
                    <Input name={`taskTitle${i}`} defaultValue={x.title} className="min-w-48 flex-1" aria-label={t("capture.task")} />
                    <Input name={`taskDue${i}`} type="date" defaultValue={x.due} className="w-40" aria-label={t("tickets.dueDate")} />
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" onClick={() => setExtra(extra + 1)}>{t("capture.addTask")}</Button>
              </fieldset>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" name="target" value="ticket" disabled={pending}>{t("capture.asTicket")}</Button>
                <Button type="submit" name="target" value="note" variant="outline" disabled={pending}>{t("capture.asNote")}</Button>
              </div>
            </>
          )}
        </ActionForm>
      </CardContent>
    </Card>
  );
}
