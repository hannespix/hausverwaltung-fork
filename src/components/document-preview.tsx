"use client";

import { useState } from "react";
import { Eye } from "lucide-react";
import { useTranslations } from "next-intl";
import { previewType } from "@/lib/preview-type";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

// Vorschau mit Bordmitteln des Browsers (PDF, Bilder, Text, Ton, Video), ohne fremdes Skript.
// Alles andere (Office, HTML) lässt sich nur herunterladen.
export function DocumentPreview({
  id,
  name,
  mime,
  attachment,
}: {
  id: string;
  name: string;
  mime: string;
  attachment?: boolean; // noch nicht übernommener Mail-Anhang (#52)
}) {
  const t = useTranslations("documents");
  const ts = useTranslations("preview");
  const [open, setOpen] = useState(false);
  const file = `/api/${attachment ? "inbound-attachments" : "documents"}/${id}`;
  const src = `${file}?inline=1`;
  const { kind } = previewType(mime, name);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="icon" aria-label={t("preview")} title={t("preview")}>
            <Eye className="size-4" />
          </Button>
        }
      />
      <DialogContent className="w-[95vw] max-w-[1100px] sm:max-w-[1100px]">
        <DialogHeader>
          <DialogTitle className="truncate pr-8">{name}</DialogTitle>
        </DialogHeader>
        {open && (
          <>
            {kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={name} className="mx-auto max-h-[75vh] max-w-full object-contain" />
            ) : kind === "pdf" ? (
              // ohne sandbox-Attribut: darunter startet die PDF-Anzeige des Browsers nicht
              <iframe title={name} src={src} className="h-[75vh] w-full rounded-md border bg-white" />
            ) : kind === "text" ? (
              <iframe title={name} src={src} sandbox="" className="h-[75vh] w-full rounded-md border bg-white" />
            ) : kind === "audio" ? (
              <audio controls src={src} className="w-full" />
            ) : kind === "video" ? (
              <video controls src={src} className="max-h-[75vh] w-full" />
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">{ts("noPreview")}</p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {kind && (
                <Button variant="outline" size="sm" render={<a href={src} target="_blank" rel="noreferrer" />}>
                  {ts("newTab")}
                </Button>
              )}
              <Button variant="outline" size="sm" render={<a href={file} download />}>
                {t("download")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
