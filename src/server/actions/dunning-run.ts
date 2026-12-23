"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWriter } from "@/lib/rbac";
import { optionsOf, providerOf } from "@/lib/letter-shipping";
import { runDunning, type DunningRunResult } from "@/server/dunning-run";

const schema = z.object({
  leaseIds: z.array(z.string().min(1)).min(1, "Mindestens einen Mieter wählen").max(1000),
  channel: z.enum(["EMAIL", "LETTER"]),
});

export type BulkDunningState = { error?: string; result?: DunningRunResult };

/** Ausgewählte Schuldner mahnen: je Vertrag ein Schreiben mit allen Posten, die jetzt eine Mahnstufe bekommen. */
export async function dunSelected(_p: BulkDunningState, fd: FormData): Promise<BulkDunningState> {
  const user = await requireWriter();
  const r = schema.safeParse({ leaseIds: [...new Set(fd.getAll("leaseId").map(String))], channel: fd.get("channel") });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Ungültige Eingabe" };
  const provider = providerOf(fd);
  const result = await runDunning(user, r.data.leaseIds, { channel: r.data.channel, provider, options: provider ? optionsOf(fd, provider) : undefined });
  revalidatePath("/", "layout");
  return { result };
}
