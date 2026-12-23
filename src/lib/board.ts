import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/rbac";

/**
 * WEG-Objekte eines Beirats: die, in denen seine verknüpfte Person Eigentümer einer Einheit ist (der Beirat
 * wird aus den Eigentümern gewählt, § 29 WEG). Ohne verknüpfte Person keine.
 */
export async function boardProperties(user: Pick<SessionUser, "id" | "tenantId">): Promise<{ id: string; name: string }[]> {
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { personId: true } });
  if (!u?.personId) return [];
  return prisma.property.findMany({
    where: {
      tenantId: user.tenantId,
      management: "WEG",
      buildings: { some: { units: { some: { owners: { some: { personId: u.personId, tenantId: user.tenantId } } } } } },
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
