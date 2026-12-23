import { createHmac, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptSecret } from "@/lib/crypto";
import { ACCOUNT_RULE, ADDRESS_RULE, PAIR_RULE, loginThrottle, type Check } from "@/lib/login-throttle";
import { normalizeEmail } from "@/lib/password";
import { checkTotp, hashRecoveryCode } from "@/lib/totp";

/**
 * Benutzer zu einer E-Mail-Adresse, Groß-/Kleinschreibung egal. Alte Datenbanken können gemischte Schreibweisen
 * enthalten: die genaue gewinnt; passen sonst mehrere Benutzer, wird keiner geraten.
 * Verglichen wird noch einmal hier, denn „insensitive“ läuft als ILIKE und liest „_“ und „%“ als Platzhalter.
 */
export async function findUserByEmail(email: string | null | undefined): Promise<User | null> {
  const wanted = email?.trim();
  if (!wanted) return null;
  const hits = (await prisma.user.findMany({ where: { email: { equals: wanted, mode: "insensitive" } } }))
    .filter((u) => normalizeEmail(u.email) === normalizeEmail(wanted));
  return hits.find((u) => u.email === wanted) ?? (hits.length === 1 ? hits[0] : null);
}

/** Ist die Adresse schon vergeben (in irgendeiner Schreibweise, außer beim Benutzer selbst)? */
export async function emailTaken(email: string, exceptId?: string): Promise<boolean> {
  const hits = await prisma.user.findMany({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true, email: true } });
  return hits.some((u) => u.id !== exceptId && normalizeEmail(u.email) === normalizeEmail(email));
}

/** Code der App oder ein Wiederherstellungscode; beide gelten genau einmal. */
export async function consumeSecondFactor(
  user: Pick<User, "id" | "totpSecretEnc" | "totpLastStep">,
  code: string,
): Promise<boolean> {
  let step: number | null = null;
  try {
    if (user.totpSecretEnc) step = checkTotp(decryptSecret(user.totpSecretEnc), code, Date.now(), user.totpLastStep);
  } catch {
    // AUTH_SECRET geändert: das Geheimnis ist nicht mehr lesbar, Wiederherstellungscodes gelten weiter
  }
  if (step !== null) {
    // nur einer von zwei gleichzeitigen Versuchen mit demselben Code gewinnt
    const { count } = await prisma.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1;
  }
  const hash = hashRecoveryCode(code);
  const removed = await prisma.$executeRaw`UPDATE "User" SET "totpRecovery" = array_remove("totpRecovery", ${hash}) WHERE "id" = ${user.id} AND ${hash} = ANY("totpRecovery")`;
  return removed === 1;
}

// --- Bekanntes Gerät ---
// Nach einer gelungenen Anmeldung merkt sich der Browser das Konto. Von dort bleibt die Anmeldung möglich, auch
// wenn gerade jemand anderes Passwörter für dieses Konto durchprobiert. Ersetzt weder Passwort noch Code.
export const DEVICE_COOKIE = "havewa_device";
export const deviceToken = (user: Pick<User, "id" | "passwordHash">) =>
  `${user.id}.${createHmac("sha256", process.env.AUTH_SECRET ?? "").update(`device:${user.id}:${user.passwordHash}`).digest("base64url")}`;
function knownDevice(user: Pick<User, "id" | "passwordHash">, token: string | undefined): boolean {
  const want = Buffer.from(deviceToken(user));
  const have = Buffer.from(token ?? "");
  return !!process.env.AUTH_SECRET && want.length === have.length && timingSafeEqual(want, have);
}

export type LoginResult = { user: User } | { error: "credentials" | "locked" | "code_required" | "code_invalid" };

// gleicher Rechenaufwand, wenn es den Benutzer nicht gibt: sonst verrät die Antwortzeit vorhandene Konten
const DUMMY_HASH = bcrypt.hashSync("kein Benutzer", 10);

/** Anmeldung mit E-Mail, Passwort und ggf. zweitem Faktor, gebremst nach Fehlversuchen. */
export async function checkLogin(input: { email: string; password: string; code?: string; address: string; device?: string }): Promise<LoginResult> {
  if (!input.email.trim() || !input.password) return { error: "credentials" };
  const user = await findUserByEmail(input.email);
  const account = user?.id ?? normalizeEmail(input.email);
  const checks: Check[] = user && knownDevice(user, input.device)
    ? [{ key: `device:${account}`, rule: PAIR_RULE }]
    : [
        { key: `pair:${account}|${input.address}`, rule: PAIR_RULE },
        { key: `account:${account}`, rule: ACCOUNT_RULE },
        { key: `address:${input.address}`, rule: ADDRESS_RULE },
      ];
  const attempt = loginThrottle.begin(checks);
  if (!attempt) return { error: "locked" };

  const ok = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) return { error: "credentials" };
  if (user.totpEnabledAt) {
    if (!input.code?.trim()) {
      attempt.undo(); // Passwort stimmt, die Maske fragt jetzt nach dem Code
      return { error: "code_required" };
    }
    if (!(await consumeSecondFactor(user, input.code))) return { error: "code_invalid" };
  }
  attempt.success();
  return { user };
}
