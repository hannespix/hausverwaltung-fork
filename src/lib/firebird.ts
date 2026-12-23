// Liest Firebird-Datenbanken (2.x bis 5, z. B. WINCASA.FDB) direkt aus den Bytes der Datei: ohne Datenbankserver,
// ohne Zugangsdaten und ohne etwas zu verändern. Läuft im Browser und in Node.
// Gelesen wird der letzte abgeschlossene Stand; offene und zurückgenommene Änderungen zählen nicht.
// Seitenaufbau (ODS 11 bis 13): Kopf 1, Zeiger 4, Daten 5, Blob 8, Transaktionen 3.

export type FirebirdValue = string | number | boolean | null;
export type FirebirdColumn = { name: string; type: string };
export type FirebirdTable = { name: string; columns: FirebirdColumn[]; rowCount: number };
export type FirebirdDatabase = {
  version: string;
  tables: FirebirdTable[];
  /** Zahl der Stellen, die nicht lesbar waren (unvollständige oder beschädigte Datei) */
  damaged: () => number;
  read: (table: string, limit?: number) => FirebirdValue[][];
};

type Format = { type: number; scale: number; length: number; subType: number; offset: number };
type RawRecord = { transaction: number; backPage: number; backLine: number; flags: number; format: number; data: Uint8Array; full: Uint8Array };
type Relation = { id: number; name: string; system: boolean; view: boolean; fields: { name: string; id: number; pos: number }[]; formats: Record<number, Format[]> };
type Slot = ["text" | "varchar" | "short" | "long" | "quad", number?];
type Raw = string | number | [number, number] | null;

const DELETED = 1, BACK_VERSION = 2, FRAGMENT = 4, INCOMPLETE = 8, BLOB = 16, DELTA = 32, LONG_TRANSACTION = 0x400, NOT_PACKED = 0x800;
const MAX_RECORD = 65536 * 2;

const CHARSETS: Record<number, string> = {
  3: "utf-8", 4: "utf-8", 21: "iso-8859-1", 22: "iso-8859-2", 23: "iso-8859-3", 34: "iso-8859-4", 39: "iso-8859-15", 40: "iso-8859-15",
  51: "windows-1250", 52: "windows-1251", 53: "windows-1252", 54: "windows-1253", 55: "windows-1254",
};
const decoders = new Map<string, TextDecoder>();
function decodeWith(charset: string, b: Uint8Array): string {
  let d = decoders.get(charset);
  if (!d) decoders.set(charset, (d = new TextDecoder(charset)));
  return d.decode(b);
}
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
/** Ohne bekannten Zeichensatz (NONE): UTF-8, sonst Windows-1252 */
function decodeText(b: Uint8Array, charset: number): string {
  let s: string;
  if (CHARSETS[charset]) s = decodeWith(CHARSETS[charset], b);
  else {
    try {
      s = strictUtf8.decode(b);
    } catch {
      s = decodeWith("windows-1252", b);
    }
  }
  return s.replace(/[\0 ]+$/, "");
}
const two = (n: number) => String(n).padStart(2, "0");
// Tag 40587 (seit 17.11.1858) ist der 01.01.1970
const dateText = (n: number) => {
  const d = new Date((n - 40587) * 86_400_000);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
};
const timeText = (n: number) => {
  const s = Math.floor(n / 10_000);
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};

export function isFirebird(b: Uint8Array): boolean {
  if (b.length < 1024 || b[0] !== 1) return false;
  const d = new DataView(b.buffer, b.byteOffset, b.length);
  const ods = d.getUint16(18, true);
  return [1024, 2048, 4096, 8192, 16384, 32768].includes(d.getUint16(16, true)) && ((ods & 0x8000) !== 0 || (ods >= 8 && ods <= 10));
}

const TYPE_NAMES: Record<number, string> = {
  1: "CHAR", 2: "VARCHAR", 3: "VARCHAR", 8: "SMALLINT", 9: "INTEGER", 11: "FLOAT", 12: "DOUBLE", 13: "DOUBLE", 14: "DATE", 15: "TIME", 16: "TIMESTAMP",
  17: "BLOB", 19: "BIGINT", 21: "BOOLEAN", 25: "TIME", 26: "TIMESTAMP",
};
function typeName(f: Format | undefined): string {
  if (!f || !TYPE_NAMES[f.type]) return "?";
  if (f.type <= 3) return `${TYPE_NAMES[f.type]}(${f.type === 3 ? f.length - 2 : f.length})`;
  if ([8, 9, 19].includes(f.type) && f.scale) return `NUMERIC(${-f.scale} Nachkommastellen)`;
  if (f.type === 17) return f.subType === 1 ? "BLOB TEXT" : "BLOB";
  return TYPE_NAMES[f.type];
}

export function openFirebird(b: Uint8Array): FirebirdDatabase {
  if (!isFirebird(b)) throw new Error("Das ist keine Firebird-Datenbank.");
  const d = new DataView(b.buffer, b.byteOffset, b.length);
  const u16 = (p: number) => d.getUint16(p, true);
  const u32 = (p: number) => d.getUint32(p, true);
  const pageSize = u16(16);
  const ods = u16(18) & 0x7fff;
  if (ods < 11 || ods > 13) throw new Error(`Diese Firebird-Version (Dateiformat ${ods}) wird nicht unterstützt.`);
  const minor = u16(64);
  const modern = ods >= 12; // ab Firebird 3
  if (modern && u16(42) & 0x40) throw new Error("Diese Datenbank ist verschlüsselt und lässt sich so nicht lesen.");
  const pageCount = Math.floor(b.length / pageSize);
  const recordsPerPage = Math.floor((pageSize - 28) / 17);
  let damaged = 0;

  const page = (n: number) => {
    if (!(n > 0 && n < pageCount)) throw new Error(`Seite ${n} fehlt`);
    return n * pageSize;
  };

  // ---- Datenseiten einer Tabelle (über ihre Zeigerseiten)
  const pointers: Record<number, number> = {};
  const missing = new Set<number>();
  function dataPages(relation: number): number[] {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let p = pointers[relation]; p && !seen.has(p); ) {
      seen.add(p);
      const o = page(p);
      if (b[o] !== 4) break;
      for (let i = 0, n = u16(o + 24); i < n; i++) {
        const q = u32(o + 32 + i * 4);
        if (!q) continue;
        if (q < pageCount && b[q * pageSize] === 5) out.push(q);
        else if (!missing.has(q)) {
          missing.add(q);
          damaged++;
        }
      }
      p = u32(o + 20);
    }
    return out;
  }

  // ---- Transaktionen: zwei Bit je Transaktion, 3 = abgeschlossen
  const transactionPages: number[] = [];
  function committed(t: number): boolean {
    if (!t || !transactionPages.length) return true;
    const perPage = (pageSize - 20) * 4;
    const p = transactionPages[Math.floor(t / perPage)];
    if (!p) return true;
    const i = t % perPage;
    return ((b[p * pageSize + 20 + (i >> 2)] >> ((i & 3) * 2)) & 3) === 3;
  }

  // ---- Datensätze: Lauflängen entpacken, Fortsetzungen und frühere Fassungen verfolgen
  function unpack(from: number, to: number, target: Uint8Array, at: number, plain: boolean): number {
    if (plain) {
      const n = Math.min(to - from, target.length - at);
      target.set(b.subarray(from, from + n), at);
      return at + n;
    }
    const wide = ods === 13 && minor >= 1; // Firebird 5 kennt lange Läufe
    while (from < to && at < target.length) {
      let n = d.getInt8(from++);
      if (n < 0) {
        n = -n;
        if (wide && n === 1) { n = u16(from); from += 2; }
        else if (wide && n === 2) { n = u32(from); from += 4; }
        target.fill(b[from++], at, Math.min(target.length, at + n));
        at += n;
      } else {
        n = Math.min(n, to - from, target.length - at);
        target.set(b.subarray(from, from + n), at);
        from += n;
        at += n;
      }
    }
    return at;
  }
  function line(p: number, l: number): [number, number] {
    const o = page(p);
    if (b[o] !== 5 || l >= u16(o + 22)) throw new Error("Zeile fehlt");
    const at = u16(o + 24 + l * 4);
    const n = u16(o + 26 + l * 4);
    if (!at || !n || at + n > pageSize) throw new Error("Zeile leer");
    return [o + at, o + at + n];
  }
  function fetchRecord(p: number, l: number): RawRecord {
    let [a, e] = line(p, l);
    const flags = u16(a + 10);
    const full = new Uint8Array(MAX_RECORD);
    const rec = {
      transaction: u32(a) + (modern && flags & LONG_TRANSACTION ? u16(a + 14) * 2 ** 32 : 0),
      backPage: u32(a + 4), backLine: u16(a + 8), flags, format: b[a + 12],
    };
    let at = 0;
    let f = flags;
    for (let i = 0; i < 5000; i++) {
      at = unpack(a + (f & INCOMPLETE ? 22 : modern && f & LONG_TRANSACTION ? 16 : 13), e, full, at, (f & NOT_PACKED) !== 0 && ods === 13 && minor >= 1);
      if (!(f & INCOMPLETE)) break;
      const nextPage = u32(a + 16);
      const nextLine = u16(a + 20);
      [a, e] = line(nextPage, nextLine);
      f = u16(a + 10);
    }
    return { ...rec, data: full.subarray(0, at), full };
  }
  function validRecord(p: number, l: number): RawRecord | null {
    let k = fetchRecord(p, l);
    for (let n = 0; !committed(k.transaction); n++) {
      if (!k.backPage || n > 1000) return null;
      const old = fetchRecord(k.backPage, k.backLine);
      if (k.flags & DELTA) {
        // die frühere Fassung ist nur als Unterschied zur neueren gespeichert
        const v = k.full;
        const q = old.data;
        let at = 0;
        for (let i = 0; i < q.length; ) {
          const c = (q[i++] << 24) >> 24;
          if (c > 0) {
            v.set(q.subarray(i, i + c), at);
            i += c;
            at += c;
          } else at -= c;
        }
        old.full = v;
        old.data = v.subarray(0, Math.max(at, k.data.length));
      }
      k = old;
    }
    return k.flags & DELETED ? null : k;
  }
  function* records(relation: number): Generator<RawRecord> {
    for (const p of dataPages(relation)) {
      const o = p * pageSize;
      if (u16(o + 20) !== relation) continue;
      for (let l = 0, n = u16(o + 22); l < n; l++) {
        const at = u16(o + 24 + l * 4);
        if (!at || !u16(o + 26 + l * 4) || u16(o + at + 10) & (BACK_VERSION | FRAGMENT | BLOB)) continue;
        let k: RawRecord | null;
        try {
          k = validRecord(p, l);
        } catch {
          damaged++;
          continue;
        }
        if (k) yield k;
      }
    }
  }

  // ---- Lange Texte (Blobs)
  const blobPages: Record<number, Map<number, number>> = {};
  function blob(relation: number, no: number, max = 1e6): Uint8Array {
    blobPages[relation] ??= new Map(dataPages(relation).map((p) => [u32(p * pageSize + 16), p]));
    const p = blobPages[relation].get(Math.floor(no / recordsPerPage));
    if (!p) return new Uint8Array(0);
    const [a, e] = line(p, no % recordsPerPage);
    const flags = u16(a + 10);
    if (!(flags & BLOB)) throw new Error("kein Blob");
    const level = b[a + 12];
    const parts: Uint8Array[] = [];
    if (!level) parts.push(b.subarray(a + 28, e));
    else {
      let pages: number[] = [];
      for (let q = a + 28; q + 4 <= e; q += 4) pages.push(u32(q));
      if (level === 2) {
        pages = pages.flatMap((q) => {
          const o = page(q);
          return Array.from({ length: u16(o + 24) >> 2 }, (_, i) => u32(o + 28 + i * 4));
        });
      }
      let sum = 0;
      for (const q of pages) {
        if (!q) continue;
        const o = page(q);
        parts.push(b.subarray(o + 28, o + 28 + u16(o + 24)));
        sum += u16(o + 24);
        if (sum > max) break;
      }
    }
    const all = new Uint8Array(parts.reduce((s, t) => s + t.length, 0));
    let at = 0;
    for (const t of parts) {
      all.set(t, at);
      at += t.length;
    }
    if (flags & 32) return all.subarray(0, max); // Strom statt Abschnitte
    const out = new Uint8Array(all.length);
    let n = 0;
    for (let i = 0; i + 2 <= all.length; ) {
      const len = all[i] | (all[i + 1] << 8);
      i += 2;
      out.set(all.subarray(i, i + len), n);
      n += Math.min(len, all.length - i);
      i += len;
    }
    return out.subarray(0, Math.min(n, max));
  }

  // ---- Systemtabellen: Aufbau ist fest, Ausrichtung nach Feldtyp
  const NAME: Slot = ["text", ods >= 13 ? 252 : 31], SHORT: Slot = ["short"], LONG: Slot = ["long"], QUAD: Slot = ["quad"];
  const SIZE = { short: 2, long: 4, quad: 8 }, ALIGN = { text: 1, varchar: 2, short: 2, long: 4, quad: 8 };
  function layout(slots: Slot[]) {
    let o = 4;
    return slots.map(([kind, n = 0]) => {
      const size = kind === "text" ? n : kind === "varchar" ? n + 2 : SIZE[kind];
      o = Math.ceil(o / ALIGN[kind]) * ALIGN[kind];
      const slot = { kind, at: o, size };
      o += size;
      return slot;
    });
  }
  const readSystem = (plan: ReturnType<typeof layout>, k: RawRecord): Raw[] =>
    plan.map(({ kind, at, size }, i) => {
      if (k.data[i >> 3] & (1 << (i & 7)) || at >= k.data.length) return null;
      const v = new DataView(k.full.buffer, k.full.byteOffset);
      if (kind === "text") return decodeText(k.full.subarray(at, at + size), 4);
      if (kind === "short") return v.getInt16(at, true);
      if (kind === "long") return v.getInt32(at, true);
      return [v.getUint32(at + 4, true) + k.full[at + 2] * 2 ** 32, v.getUint16(at, true)];
    });

  // RDB$PAGES: wo die Seiten jeder Tabelle beginnen
  pointers[0] = u32(20);
  const pagePlan = layout([LONG, SHORT, LONG, SHORT]);
  const pageRows = [...records(0)].map((k) => readSystem(pagePlan, k) as (number | null)[]);
  for (const [no, , sequence, type] of pageRows) if (type === 3) transactionPages[sequence!] = no!;
  for (const [no, relation, sequence, type] of pageRows) if (type === 4 && sequence === 0) pointers[relation!] = no!;

  // RDB$RELATIONS (6), RDB$RELATION_FIELDS (5), RDB$FORMATS (8)
  const relations = new Map<number, Relation>();
  const byName = new Map<string, Relation>();
  const relationPlan = layout([QUAD, QUAD, QUAD, SHORT, SHORT, SHORT, SHORT, SHORT, NAME]);
  for (const k of records(6)) {
    const r = readSystem(relationPlan, k);
    if (r[3] == null || !r[8]) continue;
    const t: Relation = { id: r[3] as number, name: r[8] as string, system: !!r[4], view: !!r[0], fields: [], formats: {} };
    relations.set(t.id, t);
    byName.set(t.name, t);
  }
  const fieldPlan = layout([NAME, NAME, NAME, NAME, NAME, ["varchar", 127], SHORT, QUAD, SHORT, SHORT]);
  for (const k of records(5)) {
    const r = readSystem(fieldPlan, k);
    const t = byName.get(r[1] as string);
    if (t && r[9] != null) t.fields.push({ name: r[0] as string, id: r[9] as number, pos: (r[6] ?? r[9]) as number });
  }
  const formatPlan = layout([SHORT, SHORT, QUAD]);
  for (const k of records(8)) {
    const [relation, no, ref] = readSystem(formatPlan, k) as [number, number, [number, number] | null];
    const t = relations.get(relation);
    if (!t || t.system || !ref) continue;
    try {
      const x = blob(8, ref[0]);
      const v = new DataView(x.buffer, x.byteOffset, x.length);
      const head = modern ? 2 : 0;
      const n = head ? v.getUint16(0, true) : Math.floor(x.length / 12);
      t.formats[no & 255] = Array.from({ length: n }, (_, i) => {
        const o = head + i * 12;
        return { type: x[o], scale: v.getInt8(o + 1), length: v.getUint16(o + 2, true), subType: v.getInt16(o + 4, true), offset: v.getUint32(o + 8, true) };
      });
    } catch {
      damaged++;
    }
  }

  function value(k: RawRecord, id: number, f: Format | undefined, relation: number): FirebirdValue {
    if (!f || !f.type || !f.offset || k.data[id >> 3] & (1 << (id & 7)) || f.offset + f.length > k.full.length) return null;
    const o = f.offset;
    const a = k.full;
    const v = new DataView(a.buffer, a.byteOffset);
    const scaled = (n: number) => (f.scale ? Number((n / 10 ** -f.scale).toFixed(Math.max(0, -f.scale))) : n);
    const charset = f.subType & 255;
    switch (f.type) {
      case 1: return charset === 1 ? null : decodeText(a.subarray(o, o + f.length), charset);
      case 2: {
        let e = o;
        while (e < o + f.length && a[e]) e++;
        return decodeText(a.subarray(o, e), charset);
      }
      case 3: return charset === 1 ? null : decodeText(a.subarray(o + 2, o + 2 + Math.min(f.length - 2, v.getUint16(o, true))), charset);
      case 8: return scaled(v.getInt16(o, true));
      case 9: return scaled(v.getInt32(o, true));
      case 19: return scaled(Number(v.getBigInt64(o, true)));
      case 11: return Number(v.getFloat32(o, true).toPrecision(7));
      case 12: case 13: return v.getFloat64(o, true);
      case 14: return dateText(v.getInt32(o, true));
      case 15: case 25: return timeText(v.getUint32(o, true));
      case 16: case 26: return `${dateText(v.getInt32(o, true))} ${timeText(v.getUint32(o + 4, true))}`;
      case 21: return !!a[o];
      case 17: {
        if (f.subType !== 1) return null; // Bilder, Dateien
        const no = v.getUint32(o + 4, true) + a[o + 2] * 2 ** 32;
        if (!no && !v.getUint16(o, true)) return null;
        try {
          return decodeText(blob(relation, no, 60_000), f.scale);
        } catch {
          damaged++;
          return null;
        }
      }
      default: return null; // Felder mit Listen und Sondertypen
    }
  }

  const own = [...relations.values()].filter((t) => !t.system && !t.view && !/^(RDB|MON|SEC)\$/.test(t.name) && Object.keys(t.formats).length > 0);
  for (const t of own) t.fields.sort((x, y) => x.pos - y.pos || x.id - y.id);
  const count = (t: Relation) => {
    let n = 0;
    for (const p of dataPages(t.id)) {
      const o = p * pageSize;
      for (let l = 0, c = u16(o + 22); l < c; l++) {
        const at = u16(o + 24 + l * 4);
        if (at && u16(o + 26 + l * 4) && !(u16(o + at + 10) & (DELETED | BACK_VERSION | FRAGMENT | BLOB))) n++;
      }
    }
    return n;
  };
  return {
    version: { 11: "Firebird 2", 12: "Firebird 3", 13: minor ? "Firebird 5" : "Firebird 4" }[ods]!,
    damaged: () => damaged,
    tables: own
      .map((t) => {
        const latest = t.formats[Math.max(...Object.keys(t.formats).map(Number))];
        return { name: t.name, columns: t.fields.map((f) => ({ name: f.name, type: typeName(latest[f.id]) })), rowCount: count(t) };
      })
      .sort((x, y) => (x.name < y.name ? -1 : 1)),
    read(name, limit = Infinity) {
      const t = own.find((x) => x.name === name);
      if (!t) throw new Error(`Tabelle ${name} fehlt`);
      const out: FirebirdValue[][] = [];
      if (limit <= 0) return out;
      for (const k of records(t.id)) {
        const format = t.formats[k.format];
        if (!format) {
          damaged++;
          continue;
        }
        out.push(t.fields.map((f) => value(k, f.id, format[f.id], t.id)));
        if (out.length >= limit) break;
      }
      return out;
    },
  };
}
