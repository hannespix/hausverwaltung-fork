"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Building2, DoorOpen, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { searchPlaces, type Place } from "@/server/actions/search";
import { cn } from "@/lib/utils";

/**
 * Objekt und Einheit in einem Feld wählen: Mieter, Wohnung oder Objekt tippen, Treffer antippen.
 * Füllt die Formularfelder propertyId und unitId gemeinsam.
 */
export function PlacePicker({ defaultPlace, label }: { defaultPlace?: Place | null; label?: string }) {
  const t = useTranslations("placePicker");
  const id = useId();
  const [place, setPlace] = useState<Place | null>(defaultPlace ?? null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Place[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const latest = useRef("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const query = q.trim();
    latest.current = query;
    if (!query) return;
    const h = setTimeout(async () => {
      try {
        const r = await searchPlaces(query);
        if (latest.current !== query) return; // inzwischen weitergetippt
        setHits(r);
        setFailed(false);
        setActive(0);
      } catch {
        if (latest.current === query) setFailed(true);
      }
    }, 250);
    return () => clearTimeout(h);
  }, [q]);

  const choose = (p: Place | null) => {
    setPlace(p);
    setQ("");
    setHits(null);
    if (!p) requestAnimationFrame(() => input.current?.focus());
  };
  const open = q.trim() !== "" && !place;
  const text = (p: Place) => (p.unit ? `${p.property} · ${p.unit}` : p.property);

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label ?? t("label")}</Label>
      <input type="hidden" name="propertyId" value={place?.propertyId ?? ""} />
      <input type="hidden" name="unitId" value={place?.unitId ?? ""} />
      {place ? (
        <div className="flex items-center gap-2 rounded-lg border border-input py-1 pr-1 pl-3 text-sm dark:bg-input/30" data-testid="place-chosen">
          <span className="min-w-0 flex-1">
            <span className="block break-words font-medium">{text(place)}</span>
            <span className="block text-xs text-muted-foreground">{place.unit ? place.tenants : t("wholeProperty")}</span>
          </span>
          <Button type="button" variant="ghost" size="icon" onClick={() => choose(null)} aria-label={t("clear")} title={t("clear")}>
            <X className="size-4" />
          </Button>
        </div>
      ) : (
        <Input
          ref={input}
          id={id}
          type="search"
          autoComplete="off"
          role="combobox"
          aria-expanded={open && !!hits?.length}
          aria-controls={`${id}-list`}
          aria-activedescendant={open && hits?.length ? `${id}-${active}` : undefined}
          placeholder={t("placeholder")}
          value={q}
          onChange={(e) => {
            // Getippt, aber nichts gewählt: beim Absenden melden statt die Zuordnung still zu verlieren
            e.target.setCustomValidity(e.target.value.trim() ? t("choose") : "");
            setQ(e.target.value);
            if (!e.target.value.trim()) setHits(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && open) {
              e.preventDefault(); // Treffer übernehmen statt das Formular abzusenden
              if (hits?.[active]) choose(hits[active]);
            } else if (hits?.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setActive((a) => (a + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
            }
          }}
        />
      )}
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={t("results")} className="max-h-60 overflow-y-auto rounded-lg border border-input p-1">
          {failed ? (
            <li className="px-2 py-1.5 text-sm text-destructive">{t("failed")}</li>
          ) : !hits ? (
            <li className="px-2 py-1.5 text-sm text-muted-foreground">{t("searching")}</li>
          ) : hits.length === 0 ? (
            <li className="px-2 py-1.5 text-sm text-muted-foreground">{t("none")}</li>
          ) : (
            hits.map((p, i) => (
              <li
                key={p.unitId ?? p.propertyId}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(p)}
                className={cn("flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm", i === active && "bg-muted")}
              >
                {p.unit ? <DoorOpen className="size-4 shrink-0 text-muted-foreground" /> : <Building2 className="size-4 shrink-0 text-muted-foreground" />}
                <span className="min-w-0">
                  <span className="block break-words">{text(p)}</span>
                  <span className="block text-xs text-muted-foreground">{p.unit ? p.tenants || t("vacant") : t("wholeProperty")}</span>
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
