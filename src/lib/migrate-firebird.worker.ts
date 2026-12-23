import { toCsv } from "@/lib/csv";
import { databaseBytes, openDatabase, SourceError, type OpenedDatabase } from "@/lib/migrate-firebird";
import type { Mapping } from "@/lib/migrate-fields";
import { suggestMapping } from "@/lib/migrate-fields";

// Liest die Datenbank im Hintergrund, damit die Seite bei großen Dateien bedienbar bleibt.

export type DbTable = {
  name: string;
  /** fertig verknüpfte Liste statt einzelner Tabelle */
  kind?: "tenants" | "owners";
  links?: string[];
  header: string[];
  sample: string[][];
  rowCount: number;
  mapping: Mapping;
};
export type WorkerRequest = { id: number; file: File } | { id: number; csv: number; limit: number };
export type DbSummary = { version: string; damaged: number; structure: string; tables: DbTable[] };
export type WorkerReply = { id: number; error?: string; summary?: DbSummary; csv?: string };

let db: OpenedDatabase | null = null;
const cut = (rows: string[][]) => rows.map((r) => r.map((c) => c.slice(0, 80)));

async function handle(m: WorkerRequest): Promise<Omit<WorkerReply, "id">> {
  if ("file" in m) {
    db = openDatabase(await databaseBytes(m.file));
    return {
      summary: {
        version: db.version,
        damaged: db.damaged,
        structure: db.structure,
        tables: [
          ...db.joined.map((t) => ({ name: t.name, kind: t.kind, links: t.links, header: t.rows[0], sample: cut(t.rows.slice(1, 6)), rowCount: t.rows.length - 1, mapping: t.mapping })),
          ...db.tables.map((t) => ({ ...t, sample: cut(t.sample), mapping: suggestMapping(t.header) })),
        ],
      },
    };
  }
  if (!db) return { error: "unknown" };
  const joined = db.joined[m.csv];
  if (joined) return { csv: toCsv(joined.rows[0], joined.rows.slice(1)) };
  const t = db.tables[m.csv - db.joined.length];
  return { csv: toCsv(t.header, db.rows(t.name, m.limit)) };
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  let reply: Omit<WorkerReply, "id">;
  try {
    reply = await handle(e.data);
  } catch (err) {
    reply = { error: err instanceof SourceError ? err.code : err instanceof RangeError ? "tooBig" : "damaged" };
  }
  self.postMessage({ id: e.data.id, ...reply } satisfies WorkerReply);
};
