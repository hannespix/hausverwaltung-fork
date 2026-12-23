import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

// KI-, SMTP- und IMAP-Zugangsdaten am Mandanten liegen verschlüsselt in der Datenbank. Ältere Stände haben sie im
// Klartext gespeichert: beim Lesen weiter gültig, beim Serverstart einmalig umgestellt.

const FIELDS = ["aiApiKey", "smtpPassword", "imapPassword"] as const;
const isEncrypted = (v: string) => v.startsWith("v1:");

/** Gespeicherten Wert lesen, verschlüsselt oder alter Klartext. Nicht entschlüsselbar (AUTH_SECRET geändert) → null. */
export function readSecret(stored: string | null | undefined): string | null {
  if (!stored || !isEncrypted(stored)) return stored || null;
  try {
    return decryptSecret(stored);
  } catch {
    console.error("[secrets] Zugangsdaten nicht entschlüsselbar (AUTH_SECRET geändert?). Bitte in den Einstellungen neu eingeben.");
    return null;
  }
}

/** Alte Klartextwerte aller Mandanten verschlüsseln. Mehrfach aufrufbar. */
export async function encryptStoredSecrets(): Promise<number> {
  const tenants = await prisma.tenant.findMany({
    where: { OR: FIELDS.map((f) => ({ [f]: { not: null }, NOT: { [f]: { startsWith: "v1:" } } })) },
    select: { id: true, aiApiKey: true, smtpPassword: true, imapPassword: true },
  });
  let n = 0;
  for (const t of tenants) {
    for (const f of FIELDS) {
      const plain = t[f];
      if (!plain || isEncrypted(plain)) continue;
      // nur ersetzen, wenn inzwischen niemand einen neuen Wert gespeichert hat
      n += (await prisma.tenant.updateMany({ where: { id: t.id, [f]: plain }, data: { [f]: encryptSecret(plain) } })).count;
    }
  }
  return n;
}
