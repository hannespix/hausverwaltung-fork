import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { compareSortValues, unitSortKey, type SortState } from "@/lib/data-table";
import { pageOf } from "@/lib/table-page";

// Offene Salden der Sollstellungen in SQL statt über alle je erzeugten Sollstellungen im Speicher. „Bezahlt“ ist die
// Summe aller zugeordneten Zahlungen, offen = Betrag − bezahlt, gerechnet mit den Dezimalwerten der Datenbank.

export type ChargeStatus = "OPEN" | "PARTIAL" | "PAID" | "OVERDUE";

export interface OpenItem {
  id: string;
  leaseId: string | null;
  type: string;
  period: Date;
  dueDate: Date;
  amount: number;
  paid: number;
  open: number;
  status: ChargeStatus;
}

type RawItem = Omit<OpenItem, "amount" | "paid" | "open"> & { amount: Prisma.Decimal; paid: Prisma.Decimal; open: Prisma.Decimal };
const toItem = (r: RawItem): OpenItem => ({ ...r, amount: Number(r.amount), paid: Number(r.paid), open: Number(r.open) });

/** Zeitpunkt für Vergleiche mit timestamp-Spalten (UTC ohne Zone), unabhängig von der Zeitzone der Datenbanksitzung. */
const ts = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;

/** CTE „items“: je Sollstellung bezahlt, offen und Status. */
const items = (tenantId: string, now: Date) => Prisma.sql`
  paid AS (
    SELECT "chargeId", SUM(amount) AS paid FROM "Payment"
    WHERE "tenantId" = ${tenantId} AND "chargeId" IS NOT NULL GROUP BY "chargeId"
  ),
  base AS (
    SELECT c.id, c."leaseId", c.type::text AS type, c.period, c."dueDate", c.amount,
           COALESCE(p.paid, 0) AS paid, c.amount - COALESCE(p.paid, 0) AS open
    FROM "Charge" c LEFT JOIN paid p ON p."chargeId" = c.id
    WHERE c."tenantId" = ${tenantId}
  ),
  items AS (
    SELECT *, CASE WHEN open <= 0 THEN 'PAID' WHEN "dueDate" < ${ts(now)} THEN 'OVERDUE' WHEN paid > 0 THEN 'PARTIAL' ELSE 'OPEN' END AS status
    FROM base
  )`;

/** Summe aller offenen Beträge (Überzahlungen zählen nicht dagegen). */
export async function totalOpen(tenantId: string): Promise<number> {
  const [r] = await prisma.$queryRaw<{ sum: Prisma.Decimal | null }[]>`
    WITH ${items(tenantId, new Date())} SELECT SUM(open) AS sum FROM items WHERE open > 0`;
  return Number(r?.sum ?? 0);
}

/** Jahre, für die es Sollstellungen gibt, neuestes zuerst. */
export async function chargeYears(tenantId: string): Promise<number[]> {
  const r = await prisma.$queryRaw<{ y: number }[]>`
    SELECT DISTINCT EXTRACT(YEAR FROM period)::int AS y FROM "Charge" WHERE "tenantId" = ${tenantId} ORDER BY y DESC`;
  return r.map((x) => x.y);
}

export interface OpenItemFilter {
  /** UNPAID = alles außer bezahlt, ALL = alles, sonst ein Status */
  status: string;
  type?: string;
  leaseId?: string;
  year?: number;
}

const SORT: Record<string, Prisma.Sql> = {
  period: Prisma.sql`period`,
  type: Prisma.sql`type`,
  amount: Prisma.sql`amount`,
  open: Prisma.sql`open`,
  due: Prisma.sql`"dueDate"`,
  status: Prisma.sql`array_position(ARRAY['OVERDUE','OPEN','PARTIAL','PAID'], status)`,
};

/** Sortierbare Spalten der Sollstellungen; „unit“ sortiert in Hausreihenfolge (lib/data-table). */
export const isChargeSort = (col: string) => col === "unit" || col in SORT;

/** Eine Seite Sollstellungen mit Filter und Sortierung; Standard: Fälligkeit, neueste zuerst. */
export async function openItemsPage(
  tenantId: string,
  f: OpenItemFilter,
  sort: SortState | null,
  o: { page?: string; pageSize: number },
): Promise<{ rows: OpenItem[]; count: number; page: number; pages: number }> {
  const now = new Date();
  const where = Prisma.sql`WHERE TRUE
    ${f.status === "ALL" ? Prisma.empty : f.status === "UNPAID" ? Prisma.sql`AND status <> 'PAID'` : Prisma.sql`AND status = ${f.status}`}
    ${f.type ? Prisma.sql`AND type = ${f.type}` : Prisma.empty}
    ${f.leaseId ? Prisma.sql`AND "leaseId" = ${f.leaseId}` : Prisma.empty}
    ${f.year ? Prisma.sql`AND EXTRACT(YEAR FROM period)::int = ${f.year}` : Prisma.empty}`;
  const cte = items(tenantId, now);

  if (sort?.col === "unit") {
    // Etagenreihenfolge kennt nur die App: Verträge im Speicher ordnen, Sollstellungen nur als id + Vertrag
    const [light, leases] = await Promise.all([
      prisma.$queryRaw<{ id: string; leaseId: string | null }[]>`WITH ${cte} SELECT id, "leaseId" FROM items ${where} ORDER BY "dueDate" DESC, id`,
      prisma.lease.findMany({
        where: { tenantId },
        select: { id: true, unit: { select: { label: true, building: { select: { property: { select: { name: true } } } } } } },
      }),
    ]);
    const key = new Map(leases.map((l) => [l.id, unitSortKey(l.unit.building.property.name, l.unit.label)]));
    light.sort((a, b) => compareSortValues(key.get(a.leaseId ?? ""), key.get(b.leaseId ?? ""), sort.dir));
    const { page, pages } = pageOf(o.page, light.length, o.pageSize);
    const ids = light.slice((page - 1) * o.pageSize, page * o.pageSize).map((r) => r.id);
    const rows = ids.length
      ? await prisma.$queryRaw<RawItem[]>`WITH ${cte} SELECT * FROM items WHERE id IN (${Prisma.join(ids)})`
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return { rows: ids.flatMap((id) => (byId.has(id) ? [toItem(byId.get(id)!)] : [])), count: light.length, page, pages };
  }

  const [{ count }] = await prisma.$queryRaw<{ count: number }[]>`WITH ${cte} SELECT COUNT(*)::int AS count FROM items ${where}`;
  const { page, pages } = pageOf(o.page, count, o.pageSize);
  const dir = sort?.dir === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const order = sort && SORT[sort.col] ? Prisma.sql`${SORT[sort.col]} ${dir}, ` : Prisma.empty;
  const rows = await prisma.$queryRaw<RawItem[]>`
    WITH ${cte} SELECT * FROM items ${where} ORDER BY ${order}"dueDate" DESC, id LIMIT ${o.pageSize} OFFSET ${(page - 1) * o.pageSize}`;
  return { rows: rows.map(toItem), count, page, pages };
}

/** Alle offenen Sollstellungen (oder nur die eines Vertrags), älteste Fälligkeit zuerst. */
export async function unpaidItems(tenantId: string, leaseId?: string): Promise<OpenItem[]> {
  const rows = await prisma.$queryRaw<RawItem[]>`
    WITH ${items(tenantId, new Date())} SELECT * FROM items
    WHERE open > 0 ${leaseId ? Prisma.sql`AND "leaseId" = ${leaseId}` : Prisma.empty}
    ORDER BY "dueDate", period, type, id`;
  return rows.map(toItem);
}

export interface PropertyDebt {
  propertyId: string | null;
  name: string | null;
  debtors: number;
  items: number;
  dunned: number;
  maxDelay: number;
  debt: number;
}

/** Offene Posten je Objekt für das Mahnwesen; minDays = Mindestverzug in Tagen. */
export async function debtByProperty(tenantId: string, minDays: number, now = new Date()): Promise<PropertyDebt[]> {
  const rows = await prisma.$queryRaw<(Omit<PropertyDebt, "debt"> & { debt: Prisma.Decimal })[]>`
    WITH ${items(tenantId, now)},
    due AS (
      SELECT i.*, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (${ts(now)} - i."dueDate")) / 86400))::int AS delay,
             EXISTS (SELECT 1 FROM "DunningNotice" d WHERE d."chargeId" = i.id AND d."tenantId" = ${tenantId}) AS dunned
      FROM items i WHERE i.open > 0
    )
    SELECT pr.id AS "propertyId", pr.name, COUNT(DISTINCT due."leaseId")::int AS debtors, COUNT(*)::int AS items,
           COUNT(*) FILTER (WHERE due.dunned)::int AS dunned, MAX(due.delay)::int AS "maxDelay", SUM(due.open) AS debt
    FROM due
    LEFT JOIN "Lease" l ON l.id = due."leaseId"
    LEFT JOIN "Unit" u ON u.id = l."unitId"
    LEFT JOIN "Building" b ON b.id = u."buildingId"
    LEFT JOIN "Property" pr ON pr.id = b."propertyId"
    WHERE due.delay >= ${minDays}
    GROUP BY pr.id, pr.name
    ORDER BY debt DESC`;
  return rows.map((r) => ({ ...r, debt: Number(r.debt) }));
}

export interface DebtorItem {
  id: string;
  leaseId: string;
  open: number;
  dueDate: Date;
  level: number;
  lastDunning: Date | null;
}

/** Überfällige Posten mit Mahnstand je Sollstellung, älteste zuerst; Grundlage der Schuldnerliste und des Mahnlaufs. */
export async function overdueItems(tenantId: string, o: { minDays?: number; leaseIds?: string[]; now?: Date } = {}): Promise<DebtorItem[]> {
  const now = o.now ?? new Date();
  if (o.leaseIds && o.leaseIds.length === 0) return [];
  const rows = await prisma.$queryRaw<(Omit<DebtorItem, "open"> & { open: Prisma.Decimal })[]>`
    WITH ${items(tenantId, now)}
    SELECT i.id, i."leaseId", i.open, i."dueDate", COALESCE(d.level, 0)::int AS level, d.last AS "lastDunning"
    FROM items i
    LEFT JOIN (SELECT "chargeId", MAX(level) AS level, MAX(date) AS last FROM "DunningNotice" WHERE "tenantId" = ${tenantId} GROUP BY "chargeId") d
      ON d."chargeId" = i.id
    WHERE i.status = 'OVERDUE' AND i."leaseId" IS NOT NULL
      AND FLOOR(EXTRACT(EPOCH FROM (${ts(now)} - i."dueDate")) / 86400) >= ${o.minDays ?? 0}
      ${o.leaseIds ? Prisma.sql`AND i."leaseId" IN (${Prisma.join(o.leaseIds)})` : Prisma.empty}
    ORDER BY i."dueDate", i.period, i.type, i.id`;
  return rows.map((r) => ({ ...r, open: Number(r.open) }));
}
