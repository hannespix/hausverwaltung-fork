"use client";

import { useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { MAX_PHOTO_MB, MAX_PHOTOS, PHOTO_ACCEPT, checkPhotos } from "@/lib/photo-upload";

/** Fotos zur Meldung: aufnehmen oder auswählen, einzeln entfernen. Feldname `photos`; geprüft wird auf dem Server. */
export function PhotoField() {
  const t = useTranslations("portalReport");
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState(false);

  // Die Auswahl des Browsers ersetzt immer alles: Dateien selbst sammeln und ins Feld zurückschreiben
  const put = (next: File[]) => {
    const dt = new DataTransfer();
    next.forEach((f) => dt.items.add(f));
    if (input.current) input.current.files = dt.files;
    setFiles(next);
  };
  const add = (picked: File[]) => {
    const next = [...files, ...picked];
    const bad = !!checkPhotos(next);
    setError(bad);
    put(bad ? files : next);
  };

  return (
    <div className="space-y-2">
      <input
        ref={input}
        type="file"
        name="photos"
        accept={PHOTO_ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-label={t("photos")}
        onChange={(e) => add([...(e.target.files ?? [])])}
      />
      <Button type="button" variant="outline" className="w-full" disabled={files.length >= MAX_PHOTOS} onClick={() => input.current?.click()}>
        <Camera className="size-4" />
        {t("addPhotos")}
      </Button>
      {files.length > 0 && (
        <ul className="space-y-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${f.lastModified}-${i}`} className="flex items-center justify-between gap-2 rounded-md border pl-3 text-sm">
              <span className="min-w-0 truncate">{f.name}</span>
              <Button type="button" variant="ghost" size="icon" aria-label={t("remove", { name: f.name })} onClick={() => put(files.filter((_, n) => n !== i))}>
                <X className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className={`text-xs ${error ? "text-destructive" : "text-muted-foreground"}`}>{t("limit", { count: MAX_PHOTOS, mb: MAX_PHOTO_MB })}</p>
    </div>
  );
}
