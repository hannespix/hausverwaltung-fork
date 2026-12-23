import { type Mapping, type MigrateField, parseImportDate, parseImportNumber } from "@/lib/migrate-fields";
import type { SourceTable } from "@/lib/migrate-source";

// Datenbanken (Win-CASA, Domus …) verteilen einen Mieter auf mehrere Tabellen: Bewohner → Wohnung → Objekt, dazu
// Beträge als eigene Zeilen. Der Aufbau ist nicht dokumentiert und unterscheidet sich je Version. Deshalb werden die
// Verknüpfungen aus Namen UND Werten erkannt (ein Verweis zählt nur, wenn mindestens 80 % der Werte drüben vorkommen)
// und zu einer Liste mit einer Zeile je Mietverhältnis zusammengeführt. Läuft im Browser und auf dem Server.

export type JoinedTable = SourceTable & {
  mapping: Mapping;
  /** erkannte Verknüpfungen, z. B. „BEWOHNER → WOHNUNG“ */
  links: string[];
  kind: "tenants" | "owners";
};

const SEP = " · ";
/** Wörter eines Spalten- oder Tabellennamens, vergleichbar: BEW_ID, BewId → „bew id“ */
export function words(s: string): string {
  return s
    .replace(/([a-zäöüß\d])([A-ZÄÖÜ])/g, "$1 $2")
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/²/g, "2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
const isKeyName = (s: string) => /(^|\s)(id|nr|nummer|key|ref|kennung)$|(id|nr)$/.test(words(s));
const stem = (s: string) =>
  words(s).replace(/\b(id|nr|nummer|key|ref|fk|pk|tbl|t|k|lfd|kennung|no)\b/g, " ").replace(/\s+/g, "").replace(/(id|nr)$/, "");
const related = (a: string, b: string) => a.length > 1 && b.length > 1 && (a === b || (a.length > 2 && b.startsWith(a)) || (b.length > 2 && a.startsWith(b)));

// ---------- Spalten erkennen: Name der Spalte, Name der Tabelle und Inhalt zählen zusammen ----------

const isMail = (x: string) => /^\S+@\S+\.\S+$/.test(x);
const isText = (x: string) => /[a-zäöü]/i.test(x);
const between = (a: number, b: number) => (x: string) => {
  const n = parseImportNumber(x);
  return n != null && n >= a && n <= b;
};
const isDate = (x: string) => !!parseImportDate(x);
type Rule = { field: MigrateField | "houseNo"; exact: RegExp; near: RegExp; not: RegExp; value: (x: string) => boolean; table?: RegExp };
const HOUSE = /objekt|haus|liegen|gebaeude|immob|wirtschaftseinheit/;
const HOME = /wohnung|einheit/;
const PEOPLE = /bewohner|mieter|person|adress|eigent|kontakt/;
const NEVER = /(?!)/;
const RULES: Rule[] = [
  { field: "propertyName", exact: /^(objekt|haus|liegenschaft|immobilie|bezeichnung|(objekt|haus|liegenschafts?) ?(name|bezeichnung))$/, near: /objekt|haus|liegenschaft|gebaeude|bezeichnung/, not: /\bid\b|\bnr\b|nummer|geld|meister|bank|plz|ort\b|art\b|typ|verwalt|strasse/, value: isText, table: HOUSE },
  { field: "propertyStreet", exact: /^(strasse|str|anschrift|adresse|(objekt|haus) ?(strasse|anschrift)|strasse.*hausn.*)$/, near: /strasse|\bstr\b|anschrift/, not: /\bid\b|neue|bank|firma/, value: isText, table: HOUSE },
  { field: "houseNo", exact: /^(haus ?n(umme)?r|hnr|hausnummer)$/, near: /hausn(umme)?r|\bhnr\b/, not: /neue|bank/, value: (x) => /^\d+\s*[a-z]?([-/]\d+)?$/i.test(x), table: HOUSE },
  { field: "propertyZip", exact: /^(plz|postleitzahl)$/, near: /plz|postleit/, not: /neue|bank|firma/, value: (x) => /^\d{4,5}$/.test(x), table: HOUSE },
  { field: "propertyCity", exact: /^(ort|stadt|wohnort)$/, near: /\bort\b|stadt/, not: /neue|bank|geburt|firma|teil/, value: isText, table: HOUSE },
  { field: "unitLabel", exact: /^(lage|wohnung|einheit|we|wohnungs? ?(name|nr|nummer|bezeichnung|lage)|einheit(en)? ?(name|nr|nummer|bezeichnung)|mieteinheit|etage|bezeichnung)$/, near: /lage|wohnung|einheit|etage|geschoss|stockwerk|\bwe\b/, not: /\bid\b|flaeche|qm|anzahl|anteil/, value: (x) => x !== "", table: HOME },
  { field: "area", exact: /^((wohn|nutz)?flaeche|qm|m2|wfl|groesse|flaeche ?(qm|m2)?|qm flaeche)$/, near: /flaeche|\bqm\b|\bm2\b|\bwfl\b/, not: /heiz|gesamt|garten/, value: between(5, 5000), table: HOME },
  { field: "rooms", exact: /^(zimmer|raeume|zimmer ?(anzahl|zahl)|anzahl ?zimmer)$/, near: /zimmer|raeume/, not: /\bid\b|temp/, value: between(0.5, 20), table: HOME },
  { field: "mea", exact: /^(mea|miteigentumsanteile?|anteil|anteile|tausendstel)$/, near: /\bmea\b|miteigentum|tausendstel/, not: /\bid\b/, value: between(0.01, 1e6) },
  { field: "salutation", exact: /^anrede$/, near: /anrede/, not: /brief|\bid\b/, value: isText, table: PEOPLE },
  { field: "lastName", exact: /^(name|nachname|mieter|(mieter|bewohner|eigentuemer) ?name|bewohner|eigentuemer|familienname|vollname|name ?1|mietpartei)$/, near: /nachname|name|mieter|bewohner|eigentuemer|partei/, not: /vor ?name|\bid\b|\bnr\b|nummer|bank|datei|firma|strasse|name ?2|konto|kurz|benutzer|\bart\b|typ/, value: isText, table: PEOPLE },
  { field: "firstName", exact: /^(vor ?name ?1?|rufname)$/, near: /vorname/, not: /2/, value: isText, table: PEOPLE },
  { field: "email", exact: /^(e ?mail|mail|e ?mail ?adresse|e ?mail ?1)$/, near: /mail/, not: /2|zweit/, value: isMail, table: PEOPLE },
  { field: "phone", exact: /^(telefon|tel|mobil|handy|telefon ?(privat|1|nr|nummer)|rufnummer)$/, near: /telefon|\btel\b|mobil|handy|rufn/, not: /fax|\b2\b|dienst/, value: (x) => /\d{3}/.test(x), table: PEOPLE },
  { field: "iban", exact: /^iban$/, near: /iban/, not: /empf|vermiet|haus/, value: (x) => /^[A-Z]{2}\d{2}/.test(x) },
  { field: "personCount", exact: /^(personen|personen ?(zahl|anzahl)|anzahl ?personen|bewohnerzahl)$/, near: /personen/, not: /\bid\b/, value: between(1, 20) },
  { field: "leaseStart", exact: /^(einzug|mietbeginn|beginn|vertragsbeginn|einzugsdatum|einzug ?(am|datum)|mieter ?seit|seit|von)$/, near: /einzug|beginn|seit/, not: /zahl|abrechn|ende|kuend/, value: isDate },
  { field: "leaseEnd", exact: /^(auszug|mietende|ende|vertragsende|auszugsdatum|auszug ?(am|datum)|bis)$/, near: /auszug|ende\b/, not: /zahl|abrechn|send|laden|kalender/, value: isDate },
  { field: "rentCold", exact: /^(kaltmiete|netto ?(kalt)?miete|grundmiete|miete|miete ?(kalt|netto)|nkm|kalt)$/, near: /kaltmiete|nettomiete|grundmiete|miete/, not: /warm|gesamt|brutto|neben|heiz|beginn|ende|art|seit|stell|garage|konto|\bid\b|erhoeh/, value: between(1, 1e5) },
  { field: "prepayNk", exact: /^(nebenkosten|nk|bk|betriebskosten|(nk|bk|nebenkosten) ?vorauszahlung|vorauszahlung)$/, near: /nebenkosten|betriebskosten|\bnk\b|\bbk\b|vorauszahlung/, not: /heiz|\bid\b|schluessel|art|warm/, value: between(0, 1e4) },
  { field: "prepayHk", exact: /^(heizkosten|hk|(heizkosten|hk) ?vorauszahlung|heizung)$/, near: /heizkosten|\bhk\b/, not: /\bid\b|schluessel|art\b|anteil/, value: between(0, 1e4) },
  { field: "deposit", exact: /^(kaution|kautions? ?(betrag|hoehe)|mietkaution)$/, near: /kaution/, not: /\bid\b|konto|datum|art|bank|iban|zins/, value: between(0, 1e6) },
  { field: "note", exact: /^(bemerkung|bemerkungen|notiz|notizen|memo)$/, near: NEVER, not: /\bid\b/, value: isText, table: PEOPLE },
];

type Guess = Partial<Record<Rule["field"], number>>;
/** Spalten „Tabelle · Spalte“ nach Name und Inhalt den Feldern zuordnen. */
export function guessColumns(header: string[], rows: string[][]): Guess {
  const step = Math.max(1, Math.ceil(rows.length / 400));
  const sample = step === 1 ? rows : rows.filter((_, i) => i % step === 0);
  const found: { score: number; field: Rule["field"]; col: number }[] = [];
  header.forEach((h, col) => {
    const parts = h.split(SEP);
    const name = words(parts[parts.length - 1]);
    const table = parts.length > 1 ? words(parts.slice(0, -1).join(" ")) : "";
    const values = sample.map((r) => r[col] ?? "").filter((x) => x !== "");
    if (!values.length) return;
    for (const r of RULES) {
      let score = r.exact.test(name) ? 60 : r.near.test(name) ? 32 : 0;
      if (r.not.test(name)) score -= 45;
      const fit = values.filter(r.value).length / values.length;
      if ((r.field === "email" || r.field === "iban") && fit > 0.8) score += 60;
      if (score <= 0) continue;
      score += fit > 0.7 ? 15 : fit < 0.4 ? -40 : 0;
      score += (8 * values.length) / sample.length;
      if (r.table && table) score += r.table.test(table) ? 14 : -12;
      if (score > 25) found.push({ score, field: r.field, col });
    }
  });
  const out: Guess = {};
  const used = new Set<number>();
  for (const f of found.sort((a, b) => b.score - a.score || a.col - b.col)) {
    if (out[f.field] !== undefined || used.has(f.col)) continue;
    out[f.field] = f.col;
    used.add(f.col);
  }
  return out;
}

// ---------- Tabellen verknüpfen ----------

type Table = { name: string; cols: string[]; rows: string[][]; keys?: Key[] };
type Key = { col: number; name: string; rows: Map<string, string[]> };
type Link = { score: number; col: number; to: Table; key: Key };

/** eindeutige Schlüsselspalten einer Tabelle */
function keysOf(t: Table): Key[] {
  if (t.keys) return t.keys;
  const out: Key[] = [];
  t.cols.forEach((name, col) => {
    if (!isKeyName(name) && col !== 0) return;
    const m = new Map<string, string[]>();
    for (const r of t.rows) {
      if (r[col] === "" || m.has(r[col])) return;
      m.set(r[col], r);
    }
    if (m.size) out.push({ col, name, rows: m });
  });
  return (t.keys = out);
}

function linksOf(t: Table, all: Table[]): Link[] {
  const out: Link[] = [];
  t.cols.forEach((name, col) => {
    if (!isKeyName(name)) return;
    const values = [...new Set(t.rows.slice(0, 4000).map((r) => r[col]).filter((x) => x !== "" && x !== "0"))];
    if (!values.length) return;
    let best: Link | null = null;
    for (const to of all) {
      if (to === t || !to.rows.length) continue;
      const target = words(to.name).replace(/^(t|tbl|tab) /, "").replace(/ /g, "");
      const st = stem(name);
      for (const key of keysOf(to)) {
        const same = words(key.name) === words(name) && words(name) !== "id";
        const near = related(st, target) || related(st, target.replace(/(en|n|e|er|s)$/, ""));
        if (!same && !near) continue;
        const hit = values.filter((x) => key.rows.has(x)).length / values.length;
        if (hit < 0.8) continue;
        const score = hit + (near ? 1 : 0) + (same ? 0.5 : 0) + (st === target ? 0.5 : 0);
        if (!best || score > best.score) best = { score, col, to, key };
      }
    }
    if (best) out.push(best);
  });
  return out.sort((a, b) => b.score - a.score);
}

const TENANT_TABLE = /bewohner|mieter|mietpartei|mietvertr|mietverh|vertrag|nutzer/;
const OWNER_TABLE = /eigentuemer/;
const SKIP_TABLE = /log\b|protokoll|histor|temp|tmp|vorlage|version|benutzer|einstell|config|bericht|buchung|zahlung|interessent|beirat|firma|handwerk|lieferant|bank\b/;
const MAX_ROWS = 400_000;

/** Wie gut taugt eine Tabelle als Ausgangspunkt (eine Zeile je Mieter bzw. Eigentümer)? */
function rate(t: Table): number {
  const n = words(t.name);
  let score = TENANT_TABLE.test(n) || OWNER_TABLE.test(n) ? 60 : /person|kontakt|adress/.test(n) ? 20 : 0;
  if (SKIP_TABLE.test(n)) score -= 50;
  const g = guessColumns(t.cols, t.rows.slice(0, 300));
  const weights: [Rule["field"], number][] = [["lastName", 25], ["leaseStart", 20], ["rentCold", 20], ["firstName", 8], ["email", 8], ["unitLabel", 8], ["iban", 4], ["leaseEnd", 6]];
  for (const [f, w] of weights) if (g[f] !== undefined) score += w;
  // ohne Verweis auf eine Wohnung oder einen Vertrag hängt der Mieter in der Luft
  if (t.cols.some((c) => isKeyName(c) && /wohn|einheit|vertr|\bwe\b|objekt/.test(words(c)))) score += 15;
  return score;
}

function flatten(main: Table, tables: Table[], today: string) {
  const header = main.cols.map((c) => main.name + SEP + c);
  const rows = main.rows.map((r) => r.slice());
  const links: string[] = [];
  const done = new Set([main]);
  const queue = [{ t: main, at: 0, depth: 0 }];
  let home: { t: Table; at: number } | null = null;
  let house: { t: Table; at: number } | null = null;
  while (queue.length) {
    const { t, at, depth } = queue.shift()!;
    if (depth > 3) continue;
    for (const l of linksOf(t, tables)) {
      if (done.has(l.to)) continue;
      done.add(l.to);
      const start = header.length;
      const empty = Array<string>(l.to.cols.length).fill("");
      header.push(...l.to.cols.map((c) => l.to.name + SEP + c));
      for (const r of rows) r.push(...(l.key.rows.get(r[at + l.col]) ?? empty));
      links.push(`${t.name} → ${l.to.name}`);
      queue.push({ t: l.to, at: start, depth: depth + 1 });
      if (!home && HOME.test(words(l.to.name))) home = { t: l.to, at: start };
      if (!house && HOUSE.test(words(l.to.name))) house = { t: l.to, at: start };
    }
  }
  const attach = (link: Link, columns: [string, Map<string, string>][], name: string) => {
    const at = link.to === main ? 0 : home!.at;
    header.push(...columns.map(([label]) => name + SEP + label));
    for (const r of rows) for (const [, m] of columns) r.push(m.get(r[at + link.key.col] ?? "") ?? "");
    links.push(`${name} → ${link.to.name}`);
  };
  // Beträge, die je Mieter untereinander stehen (Miete, Nebenkosten, Heizung als einzelne Zeilen): je Art eine Spalte,
  // bei mehreren Ständen der jüngste, der heute schon gilt
  for (const t of tables) {
    if (done.has(t) || SKIP_TABLE.test(words(t.name))) continue;
    const link = linksOf(t, home ? [main, home.t] : [main])[0];
    if (!link) continue;
    const names = t.cols.map(words);
    const amount = names.findIndex((s) => /betrag|summe|hoehe|wert|soll/.test(s));
    if (amount < 0) {
      if (keysOf(t).some((k) => k.col === link.col)) {
        done.add(t);
        attach(link, t.cols.map((c, i) => [c, new Map(t.rows.map((r) => [r[link.col], r[i]]))]), t.name);
      }
      continue;
    }
    const kind = names.findIndex((s, i) => /art|bezeichn|text|typ|konto|position/.test(s) && !isKeyName(t.cols[i]));
    const from = names.findIndex((s) => /\bab\b|von|datum|gueltig|seit/.test(s));
    const groups = new Map<string, Map<string, { d: string; v: string }>>();
    for (const r of t.rows) {
      if (r[link.col] === "") continue;
      const label = (kind < 0 ? "" : r[kind]) || "Betrag";
      const d = from < 0 ? "" : (parseImportDate(r[from])?.toISOString().slice(0, 10) ?? "");
      if (d > today) continue;
      if (!groups.has(label)) {
        if (groups.size >= 14) break; // Freitext statt Betragsart
        groups.set(label, new Map());
      }
      const g = groups.get(label)!;
      const old = g.get(r[link.col]);
      if (!old || d >= old.d) g.set(r[link.col], { d, v: r[amount] });
    }
    if (groups.size && groups.size < 14) {
      done.add(t);
      attach(link, [...groups].map(([label, m]) => [label, new Map([...m].map(([id, x]) => [id, x.v]))]), t.name);
    }
  }
  // leere Wohnungen stehen nur in der Wohnungstabelle
  if (home) {
    const h = home;
    const key = keysOf(h.t)[0];
    if (key) {
      const seen = new Set(rows.map((r) => r[h.at + key.col]));
      const onward = linksOf(h.t, tables).map((l) => ({ l, at: header.indexOf(l.to.name + SEP + l.to.cols[0]) })).filter((x) => x.at >= 0);
      for (const r of h.t.rows) {
        if (seen.has(r[key.col])) continue;
        const row = Array<string>(header.length).fill("");
        r.forEach((x, i) => (row[h.at + i] = x));
        for (const { l, at } of onward) l.key.rows.get(r[l.col])?.forEach((x, i) => (row[at + i] = x));
        rows.push(row);
      }
    }
  }
  const idOf = (x: { t: Table; at: number } | null) => {
    const key = x && keysOf(x.t)[0];
    return x && key ? x.at + key.col : null;
  };
  return { header, rows, links, homeId: idOf(home), houseId: idOf(house) };
}

/** gleiche Bezeichnung für verschiedene Dinge unterscheidbar machen: „1. OG“, „1. OG (2)“ */
function uniqueNames(rows: string[][], name: (r: string[]) => string, id: (r: string[]) => string, scope: (r: string[]) => string): string[] {
  const byId = new Map<string, string>();
  const taken = new Map<string, number>();
  return rows.map((r) => {
    const n = name(r);
    const key = id(r);
    if (!n || !key) return n;
    const k = `${scope(r)}|${key}`;
    if (!byId.has(k)) {
      const t = `${scope(r)}|${n.toLowerCase()}`;
      const c = (taken.get(t) ?? 0) + 1;
      taken.set(t, c);
      byId.set(k, c > 1 ? `${n} (${c})` : n);
    }
    return byId.get(k)!;
  });
}

function build(main: Table, tables: Table[], today: string): JoinedTable | null {
  const f = flatten(main, tables, today);
  const g = guessColumns(f.header, f.rows);
  const owners = OWNER_TABLE.test(words(main.name));
  const at = (r: string[], field: Rule["field"]) => (g[field] === undefined ? "" : r[g[field]!]);
  if (g.lastName === undefined || (g.unitLabel === undefined && f.homeId === null)) return null;

  const street = (r: string[]) => {
    const s = at(r, "propertyStreet");
    const n = at(r, "houseNo");
    return n && !s.endsWith(n) ? `${s} ${n}`.trim() : s;
  };
  const houseId = (r: string[]) => (f.houseId === null ? "" : r[f.houseId]);
  const homeId = (r: string[]) => (f.homeId === null ? "" : r[f.homeId]);
  const houses = uniqueNames(f.rows, (r) => at(r, "propertyName") || street(r) || (houseId(r) && `Objekt ${houseId(r)}`), houseId, () => "");
  const units = uniqueNames(f.rows, (r) => at(r, "unitLabel") || (homeId(r) && `Einheit ${homeId(r)}`), homeId, houseId);

  // Zielfelder vorn, mit fertigen Werten; alle übrigen Spalten dahinter, damit von Hand umgeordnet werden kann
  const front: [MigrateField, string, (r: string[], i: number) => string][] = [
    ["propertyRef", "Objekt-ID", (r) => houseId(r)],
    ["propertyName", "Objekt", (_, i) => houses[i]],
    ["propertyStreet", "Straße", street],
    ["unitLabel", "Einheit", (_, i) => units[i]],
    ["personType", "Rolle", (r) => (at(r, "lastName") ? (owners ? "Eigentümer" : "Mieter") : "")],
    ...(owners ? [["management", "Verwaltungsart", () => "WEG"] as [MigrateField, string, () => string]] : []),
  ];
  const header = [...front.map(([, label]) => label), ...f.header];
  const rows = f.rows.map((r, i) => [...front.map(([, , get]) => get(r, i)), ...r]);
  const mapping: Mapping = {};
  front.forEach(([field], i) => {
    if (rows.some((r) => r[i] !== "")) mapping[field] = i;
  });
  const own = new Set<Rule["field"]>(["propertyName", "propertyStreet", "houseNo", "unitLabel"]);
  for (const [field, col] of Object.entries(g) as [Rule["field"], number][]) if (!own.has(field)) mapping[field as MigrateField] = col + front.length;
  // ohne eigene Vornamensspalte steht der ganze Name in einem Feld
  if (mapping.firstName === undefined && mapping.lastName !== undefined) {
    mapping.fullName = mapping.lastName;
    delete mapping.lastName;
  }
  return { name: main.name, rows: [header, ...rows], mapping, links: f.links, kind: owners ? "owners" : "tenants" };
}

/** Tabellen einer Datenbank zu fertigen Listen verknüpfen: Mieter und, falls vorhanden, Eigentümer. */
export function joinTables(source: SourceTable[], today = new Date().toISOString().slice(0, 10)): JoinedTable[] {
  const tables: Table[] = source
    .filter((t) => t.rows.length > 1 && t.rows.length <= MAX_ROWS)
    .map((t) => ({ name: t.name, cols: t.rows[0], rows: t.rows.slice(1) }));
  if (tables.length < 2) return [];
  const rated = tables.map((t) => ({ t, score: rate(t) })).filter((x) => x.score >= 60).sort((a, b) => b.score - a.score || b.t.rows.length - a.t.rows.length);
  const tenant = rated.find((x) => !OWNER_TABLE.test(words(x.t.name)));
  const owner = rated.find((x) => OWNER_TABLE.test(words(x.t.name)));
  return [tenant, owner].flatMap((x) => (x ? (build(x.t, tables, today) ?? []) : []));
}

/** Aufbau einer Datenbank ohne jeden Inhalt: Namen, Datentypen und Zeilenzahlen. Zum Weitergeben an die Entwickler. */
export function describeStructure(version: string, tables: { name: string; columns: { name: string; type: string }[]; rowCount: number }[]): string {
  return [
    `Aufbau der Datenbank (${version}), ohne Inhalte`,
    `${tables.length} Tabellen`,
    ...tables.map((t) => `\n${t.name} (${t.rowCount} Zeilen)\n${t.columns.map((c) => `  ${c.name}: ${c.type}`).join("\n")}`),
  ].join("\n");
}
