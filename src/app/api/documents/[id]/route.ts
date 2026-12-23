import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { actingTenantId } from "@/lib/acting-tenant";
import { prisma } from "@/lib/prisma";
import { isStaff } from "@/lib/rbac";
import { fileResponse } from "@/lib/inline-file";
import { readFile } from "@/lib/storage";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  const tenantId = (await actingTenantId(session.user));

  // Portal-Rollen dürfen nur Dokumente laden, die ausdrücklich ihrer Person
  // zugeordnet sind. Objekt-/Wohnungs-Dokumente ohne Personenbezug (Steuer,
  // Versicherung, Kauf …) bleiben intern (Datenschutz, siehe Portal-Liste).
  let where: import("@prisma/client").Prisma.DocumentWhereInput = { id, tenantId };
  if (!isStaff(session.user.role)) {
    const u = await prisma.user.findUnique({ where: { id: session.user.id }, select: { personId: true } });
    const personId = u?.personId ?? "__none__";
    // dazu Abrechnungen der eigenen Mietverträge, wie in der Portal-Liste (#198): auch für Mitmieter
    where = { id, tenantId, OR: [{ personId }, { category: "ABRECHNUNG", lease: { renters: { some: { personId } } } }] };
  }

  const doc = await prisma.document.findFirst({ where });
  if (!doc) return new Response("Not found", { status: 404 });

  const buf = await readFile(doc.storageKey);
  // ?inline=1 → im Browser anzeigen statt herunterladen (Vorschau)
  return fileResponse(buf, doc, new URL(req.url).searchParams.get("inline") === "1");
}
