import "server-only";
import type { z } from "zod";
import { askJson, isAiConfigured, type AiConfig } from "@/lib/ai";
import { readSecret } from "@/lib/stored-secrets";
import { prisma } from "@/lib/prisma";

export async function tenantAi(tenantId: string): Promise<AiConfig> {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { aiProvider: true, aiBaseUrl: true, aiApiKey: true, aiModel: true } });
  return { provider: t?.aiProvider, baseUrl: t?.aiBaseUrl, apiKey: readSecret(t?.aiApiKey), model: t?.aiModel };
}
export const aiReady = async (tenantId: string) => isAiConfigured(await tenantAi(tenantId));

const MAX_CHARS = 60_000;

/**
 * Text auswerten: mit KI, wenn gewünscht und eingerichtet, sonst nach festen Regeln. Scheitert die KI, gelten die Regeln
 * und failed meldet das der Oberfläche. Ohne ausdrückliche Wahl (useAi) verlässt kein Text das System.
 */
export async function readText<S extends z.ZodType>(tenantId: string, o: { useAi: boolean; instruction: string; text: string; schema: S; rules: () => z.output<S> }): Promise<{ data: z.output<S>; source: "KI" | "REGELN"; failed: boolean }> {
  if (o.useAi) {
    const cfg = await tenantAi(tenantId);
    if (isAiConfigured(cfg)) {
      try {
        return { data: await askJson(cfg, o.instruction, o.text.slice(0, MAX_CHARS), o.schema), source: "KI", failed: false };
      } catch (e) {
        console.warn("[ki] Auswertung fehlgeschlagen:", e instanceof Error ? e.message : e);
        return { data: o.rules(), source: "REGELN", failed: true };
      }
    }
  }
  return { data: o.rules(), source: "REGELN", failed: false };
}
