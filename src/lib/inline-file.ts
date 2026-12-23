import path from "node:path";
import { previewType } from "@/lib/preview-type";

/** Antwort mit einer gespeicherten Datei; inline nur für passive Formate, alles andere wird heruntergeladen. */
export function fileResponse(buf: Uint8Array, file: { mime: string; name: string; storageKey: string }, wantInline: boolean): Response {
  // Dateiendung bewahren: fehlt sie im Anzeigenamen, aus dem Storage-Key ergänzen.
  const ext = path.extname(file.storageKey);
  const filename = ext && !path.extname(file.name) ? file.name + ext : file.name;
  const asciiName = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "");
  const { kind, mime } = previewType(file.mime, filename);
  const inline = wantInline && kind !== null;
  return new Response(new Uint8Array(buf), {
    headers: {
      // Text immer als reiner Text, auch XML (kein XSLT, keine Darstellung als Dokument)
      "Content-Type": !inline ? file.mime : kind === "text" ? "text/plain; charset=utf-8" : mime,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      // Dokumente können aus fremden Mails stammen (#52): keine Skripte unter unserer Origin.
      "X-Content-Type-Options": "nosniff",
      // Das PDF-Anzeigeprogramm des Browsers startet unter sandbox nicht; es läuft ohnehin außerhalb unserer Origin.
      ...(inline && kind === "pdf" ? {} : { "Content-Security-Policy": "sandbox" }),
    },
  });
}
