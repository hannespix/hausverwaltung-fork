import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * Kontakte nach Telefonnummer, unabhängig von der Schreibweise: verglichen werden nur die Ziffern, ohne die
 * geklammerte Null in „+49 (0)170“. `core` kommt aus phoneCore (lib/search-query).
 */
export async function personIdsByPhone(tenantId: string, core: string): Promise<string[]> {
  if (!/^\d+$/.test(core)) return [];
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Person"
    WHERE "tenantId" = ${tenantId} AND phone IS NOT NULL
      AND regexp_replace(replace(phone, '(0)', ''), '\\D', '', 'g') LIKE ${`%${core}%`}
    LIMIT 20`;
  return rows.map((r) => r.id);
}
