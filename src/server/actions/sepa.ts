"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/rbac";
import { cleanIban, isValidCreditorId, isValidIban } from "@/lib/sepa-debit";
import type { ActionState } from "@/lib/schemas";

/** Angaben des Gläubigers für den Lastschrifteinzug (nur Admin). Leere Felder löschen den Wert. */
export async function updateSepaConfig(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireRole(["ADMIN"]);
  const t = await getTranslations("sepa");
  const creditorId = cleanIban(String(fd.get("creditorId") ?? ""));
  const accountId = String(fd.get("accountId") ?? "");
  if (creditorId && !isValidCreditorId(creditorId)) return { error: t("problem.creditorId") };
  if (accountId) {
    const a = await prisma.account.findFirst({ where: { id: accountId, tenantId: user.tenantId }, select: { iban: true } });
    if (!isValidIban(a?.iban)) return { error: t("problem.creditorIban") };
  }
  await prisma.tenant.update({
    where: { id: user.tenantId },
    data: {
      sepaCreditorId: creditorId || null,
      sepaAccountId: accountId || null,
      sepaCreditorName: String(fd.get("creditorName") ?? "").trim() || null,
    },
  });
  await audit(user, "UPDATE", "Tenant", user.tenantId, "SEPA-Lastschrift: Gläubigerangaben");
  revalidatePath("/finances");
  return { ok: true };
}
