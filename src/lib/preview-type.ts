// Dateien aus Uploads und fremden Mails im Browser anzeigen, ohne dass etwas davon unter unserer Adresse
// ausgeführt wird: nur bekannte, passive Formate, mit festgelegtem Content-Type.

export type PreviewKind = "pdf" | "image" | "text" | "audio" | "video";

const BY_MIME: Record<string, PreviewKind> = {
  "application/pdf": "pdf",
  "image/png": "image", "image/jpeg": "image", "image/gif": "image", "image/webp": "image", "image/avif": "image", "image/bmp": "image",
  "image/svg+xml": "image", // im <img> laufen keine Skripte, direkt geöffnet verhindert es der sandbox-Header
  "text/plain": "text", "text/csv": "text", "text/markdown": "text", "application/json": "text",
  "text/xml": "text", "application/xml": "text", // E-Rechnungen (XRechnung)
  "audio/mpeg": "audio", "audio/mp4": "audio", "audio/ogg": "audio", "audio/wav": "audio", "audio/webm": "audio",
  "video/mp4": "video", "video/webm": "video",
};
const BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".txt": "text/plain", ".csv": "text/csv", ".md": "text/markdown", ".xml": "application/xml", ".json": "application/json",
};

/** Content-Type und Art der Vorschau; kind null = nicht im Browser anzeigen (HTML, Office, Unbekanntes). */
export function previewType(mime: string | null | undefined, name = ""): { kind: PreviewKind | null; mime: string } {
  const given = (mime ?? "").split(";")[0].trim().toLowerCase();
  // Mailprogramme schicken PDF und Bilder oft als application/octet-stream
  const type = given && given !== "application/octet-stream" ? given : (BY_EXT[/\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase() ?? ""] ?? "application/octet-stream");
  return { kind: BY_MIME[type] ?? null, mime: type };
}
