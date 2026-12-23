import { applyTableQuery, parseSort, readTableQuery, withFilterDefaults, type TableRowData } from "@/lib/data-table";

// Lange Listen seitenweise: Suche, Filter und Sortierung laufen auf dem Server mit derselben Logik wie im Browser
// (lib/data-table), ausgeliefert wird nur die aktuelle Seite. Der Zustand steht wie bisher in der URL.

export const TABLE_PAGE_SIZE = 50;

export type SearchParams = Record<string, string | string[] | undefined>;

/** Angaben für <DataTable paged={…}>: Trefferzahl und Blättern. */
export interface PagedInfo {
  visible: number;
  total: number;
  page: number;
  pages: number;
}

/** Suchparameter einer Seite als URLSearchParams; mehrfach vorhandene Parameter zählen einmal (der erste). */
export function toUrlParams(sp: SearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const one = Array.isArray(v) ? v[0] : v;
    if (one !== undefined) out.set(k, one);
  }
  return out;
}

/**
 * Indizes der Zeilen auf der aktuellen Seite. `?page=` außerhalb des Bereichs landet auf der nächstliegenden Seite,
 * `?all=1` liefert alle Treffer (CSV-Export).
 */
export function tablePage(
  rows: TableRowData[],
  sp: SearchParams,
  o: { defaultSort?: string; filterDefaults?: Record<string, string>; pageSize?: number } = {},
): PagedInfo & { idx: number[]; matches: number[] } {
  const params = toUrlParams(sp);
  const q = readTableQuery(params);
  const matches = applyTableQuery(rows, {
    ...q,
    sort: q.sort ?? parseSort(o.defaultSort),
    filters: withFilterDefaults(q.filters, o.filterDefaults ?? {}),
  });
  const size = params.get("all") === "1" ? Math.max(1, matches.length) : (o.pageSize ?? TABLE_PAGE_SIZE);
  const { page, pages } = pageOf(params.get("page"), matches.length, size);
  return { idx: matches.slice((page - 1) * size, page * size), matches, visible: matches.length, total: rows.length, page, pages };
}

/** Seite aus der URL auf 1…pages begrenzen. */
export function pageOf(raw: string | null | undefined, count: number, size: number): { page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(count / size));
  const n = Math.floor(Number(raw));
  return { page: Number.isFinite(n) ? Math.min(Math.max(1, n), pages) : 1, pages };
}
