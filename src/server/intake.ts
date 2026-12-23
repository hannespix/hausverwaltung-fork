import "server-only";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { deleteFile, saveFile } from "@/lib/storage";
import { queueOcr } from "@/lib/ocr";
import { getDocumentText } from "@/lib/document-text";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from "@/lib/upload-limit";

// Kleine Helfer der Vorgangs-Aktionen: Eingaben prüfen, Datei ablegen, Links in E-Mails.

// Browser schicken Zeilenenden aus Textfeldern als \r\n; alle Leser erwarten \n
export const str = (fd: FormData, k: string, max = 500) => String(fd.get(k) ?? "").replace(/\r\n?/g, "\n").trim().slice(0, max);
export const orNull = (s: string) => s || null;
export function intIn(fd: FormData, k: string, min: number, max: number): number | null {
  const n = Math.round(Number(str(fd, k)));
  return str(fd, k) && n >= min && n <= max ? n : null;
}
/** „2027-04-01“ oder „2027-04-01T09:00“ wie eingegeben (naiv als UTC, siehe wallTime). */
export function dayOrTime(v: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v)) return null;
  const d = new Date(v.length === 10 ? `${v}T00:00:00Z` : `${v}:00Z`);
  return isNaN(+d) ? null : d;
}

/** Datei ablegen und Text lesen. Text ist leer, wenn die Datei keinen enthält (Scan, Bild); die Texterkennung läuft dann im Hintergrund. */
export async function storeUpload(
  tenantId: string, file: unknown, data: { category: string; propertyId?: string | null; unitId?: string | null; ticketId?: string | null; leaseId?: string | null },
): Promise<{ id: string; name: string; text: string } | { error: string } | null> {
  if (!(file instanceof File) || file.size === 0) return null;
  if (file.size > MAX_UPLOAD_BYTES) return { error: `Datei zu groß (max. ${MAX_UPLOAD_MB} MB)` };
  const buffer = Buffer.from(await file.arrayBuffer());
  const storageKey = await saveFile(buffer, file.name);
  const doc = await prisma.document.create({
    data: { tenantId, name: file.name, mime: file.type || "application/octet-stream", size: file.size, storageKey, ...data, category: data.category as never },
  });
  queueOcr(tenantId, doc.id);
  return { id: doc.id, name: doc.name, text: await documentText(tenantId, doc.id) };
}
/** Gerade abgelegte Datei wieder entfernen, wenn der Vorgang nicht gespeichert werden konnte. */
export async function dropUpload(tenantId: string, id: string) {
  const d = await prisma.document.findFirst({ where: { id, tenantId }, select: { storageKey: true } });
  if (!d) return;
  await prisma.document.delete({ where: { id } });
  await deleteFile(d.storageKey).catch(() => {});
}
/** Text eines Dokuments: Volltext aus der Suche, sonst direkt aus der Datei; leer statt Fehler. */
export async function documentText(tenantId: string, id: string): Promise<string> {
  const d = await prisma.document.findFirst({ where: { id, tenantId }, select: { content: true } });
  if (d?.content?.trim()) return d.content;
  try {
    return (await getDocumentText(tenantId, id))?.pages.map((p) => p.text).join("\n") ?? "";
  } catch {
    return "";
  }
}

/** Adresse der App für Links in E-Mails. */
export async function baseUrl(): Promise<string> {
  const env = (process.env.APP_URL ?? process.env.AUTH_URL)?.replace(/\/api\/auth\/?$/, "").replace(/\/$/, "");
  if (env) return env;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
}
