import { isFirebird, openFirebird, type FirebirdValue } from "@/lib/firebird";
import { describeStructure, joinTables, type JoinedTable } from "@/lib/migrate-join";
import type { SourceTable } from "@/lib/migrate-source";

// Firebird-Datenbank (Win-CASA: WINCASA.FDB, WINCASA2020.FDB) für die Datenübernahme öffnen.
// Ohne Node-Abhängigkeiten: läuft im Browser (Web Worker), damit auch mehrere GB große Dateien ohne
// Upload gelesen werden können. Zum Server geht nur die Liste, die übernommen wird.

/** Meldungen als Schlüssel (messages: migrate.dbError.*), damit sie übersetzt angezeigt werden */
export class SourceError extends Error {
  constructor(public code: "backup" | "locked" | "zipEmpty" | "damaged" | "version" | "encrypted" | "unknown") {
    super(code);
  }
}

const text = (v: FirebirdValue): string => (v === null ? "" : typeof v === "boolean" ? (v ? "1" : "0") : String(v).trim());
// Größere Tabellen (Buchungen, Protokolle) sind für die Stammdaten unnötig und werden nur auf Wunsch gelesen
const JOIN_LIMIT = 60_000;

export type OpenedDatabase = {
  version: string;
  joined: JoinedTable[];
  tables: { name: string; header: string[]; rowCount: number; sample: string[][] }[];
  damaged: number;
  structure: string;
  rows: (table: string, limit: number) => string[][];
};

export function openDatabase(bytes: Uint8Array): OpenedDatabase {
  let db: ReturnType<typeof openFirebird>;
  try {
    db = openFirebird(bytes);
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    throw new SourceError(/verschlüsselt/.test(m) ? "encrypted" : /nicht unterstützt/.test(m) ? "version" : "damaged");
  }
  const filled = db.tables.filter((t) => t.rowCount > 0);
  const rows = (name: string, limit: number) => db.read(name, limit).map((r) => r.map(text));
  const cache = new Map<string, string[][]>();
  for (const t of filled) if (t.rowCount <= JOIN_LIMIT) cache.set(t.name, rows(t.name, JOIN_LIMIT));
  const source: SourceTable[] = filled.filter((t) => cache.has(t.name)).map((t) => ({ name: t.name, rows: [t.columns.map((c) => c.name), ...cache.get(t.name)!] }));
  const joined = joinTables(source);
  return {
    version: db.version,
    joined,
    tables: filled
      .map((t) => ({ name: t.name, header: t.columns.map((c) => c.name), rowCount: t.rowCount, sample: (cache.get(t.name) ?? rows(t.name, 5)).slice(0, 5) }))
      .sort((a, b) => b.rowCount - a.rowCount),
    damaged: db.damaged(),
    structure: describeStructure(db.version, db.tables),
    rows: (name, limit) => cache.get(name)?.slice(0, limit) ?? rows(name, limit),
  };
}

/** Ist das eine Datei, die im Browser gelesen wird (Datenbank, Sicherung), statt sie hochzuladen? */
export function isDatabaseFile(name: string, head: Uint8Array): boolean {
  if (isFirebird(head)) return true;
  if (/\.(fdb|gdb|fbk|gbk|wincasa|7z|rar)$/i.test(name)) return true;
  return /\.zip$/i.test(name);
}

const u16 = (b: Uint8Array, p: number) => b[p] | (b[p + 1] << 8);
const u32 = (b: Uint8Array, p: number) => (u16(b, p) | (u16(b, p + 2) << 16)) >>> 0;

/**
 * Datenbank aus der ausgewählten Datei holen: direkt oder aus einem ZIP. Kennwortgeschützte Sicherungen werden
 * nicht geöffnet, sondern erklärt: Sie lassen sich nur im Quellprogramm mit dem Kennwort zurückspielen.
 */
export async function databaseBytes(file: Blob): Promise<Uint8Array> {
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (isFirebird(head)) return new Uint8Array(await file.arrayBuffer());
  const sig = String.fromCharCode(...head.subarray(0, 4));
  if (sig.startsWith("PK")) return unzipDatabase(file);
  if (sig === "Rar!" || sig === "7z\xbc\xaf") throw new SourceError("backup");
  // gbak-Sicherung: Satzart 0 (Kopf) und Attribut 1 (Format)
  if (head[0] === 0) throw new SourceError("backup");
  throw new SourceError("unknown");
}

async function unzipDatabase(file: Blob): Promise<Uint8Array> {
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 65_557)).arrayBuffer());
  let e = tail.length - 22;
  while (e >= 0 && u32(tail, e) !== 0x06054b50) e--;
  if (e < 0) throw new SourceError("damaged");
  const dir = new Uint8Array(await file.slice(u32(tail, e + 16), u32(tail, e + 16) + u32(tail, e + 12)).arrayBuffer());
  let backup = false;
  for (let p = 0; p + 46 <= dir.length && u32(dir, p) === 0x02014b50; ) {
    const flags = u16(dir, p + 8), method = u16(dir, p + 10), size = u32(dir, p + 20);
    const nameLen = u16(dir, p + 28), local = u32(dir, p + 42);
    const name = new TextDecoder().decode(dir.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + u16(dir, p + 30) + u16(dir, p + 32);
    if (flags & 1) throw new SourceError("locked");
    if (/\.(fbk|gbk)$/i.test(name)) backup = true;
    if (!/\.(fdb|gdb|wincasa)$/i.test(name) || (method !== 0 && method !== 8)) continue;
    const lh = new Uint8Array(await file.slice(local, local + 30).arrayBuffer());
    const start = local + 30 + u16(lh, 26) + u16(lh, 28);
    const data = file.slice(start, start + size);
    const out = method === 0 ? data : new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw")));
    const bytes = new Uint8Array(await out.arrayBuffer());
    if (isFirebird(bytes)) return bytes;
  }
  throw new SourceError(backup ? "backup" : "zipEmpty");
}
