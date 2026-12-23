"use server";

import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { everyTerm, searchTerms } from "@/lib/search-query";
import { unitSortKey } from "@/lib/data-table";

/** Treffer der Ortssuche (PlacePicker): Einheit mit Objekt und Mietern oder das ganze Objekt. */
export type Place = { propertyId: string; unitId: string | null; property: string; unit: string | null; tenants: string };

const LIMIT = 12;

/** Einheiten und Objekte nach Mieter, Wohnung, Gebäude, Objekt oder Straße suchen; alle Wörter müssen vorkommen. */
export async function searchPlaces(q: string): Promise<Place[]> {
  const user = await requireWriter();
  const terms = searchTerms(String(q ?? "").slice(0, 100));
  if (terms.length === 0) return [];
  const tenantId = user.tenantId;
  const now = new Date();
  const running = { startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gte: now } }] };
  const [properties, units] = await Promise.all([
    prisma.property.findMany({
      where: { tenantId, ...everyTerm(terms, (like) => [{ name: like }, { street: like }, { city: like }]) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 4,
    }),
    prisma.unit.findMany({
      where: {
        tenantId,
        ...everyTerm(terms, (like) => [
          { label: like },
          { building: { OR: [{ name: like }, { property: { OR: [{ name: like }, { street: like }] } }] } },
          { leases: { some: { ...running, renters: { some: { person: { OR: [{ firstName: like }, { lastName: like }] } } } } } },
        ]),
      },
      select: {
        id: true, label: true,
        building: { select: { property: { select: { id: true, name: true } } } },
        leases: { where: running, select: { renters: { select: { person: { select: { firstName: true, lastName: true } } } } }, take: 1 },
      },
      take: 200, // danach nach Objekt und Etage sortiert, nur die ersten Treffer gehen an den Browser
    }),
  ]);
  return [
    ...properties.map((p) => ({ propertyId: p.id, unitId: null, property: p.name, unit: null, tenants: "" })),
    ...units
      .map((u) => ({
        propertyId: u.building.property.id, unitId: u.id, property: u.building.property.name, unit: u.label,
        tenants: (u.leases[0]?.renters ?? []).map((r) => `${r.person.firstName} ${r.person.lastName}`.trim()).join(", "),
      }))
      .sort((a, b) => unitSortKey(a.property, a.unit).localeCompare(unitSortKey(b.property, b.unit), "de", { numeric: true })),
  ].slice(0, LIMIT);
}
