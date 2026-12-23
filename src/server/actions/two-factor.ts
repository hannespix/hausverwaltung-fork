"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { endOtherSessions } from "@/auth";
import { audit } from "@/lib/audit";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { PAIR_RULE, loginThrottle } from "@/lib/login-throttle";
import { prisma } from "@/lib/prisma";
import { qrPath } from "@/lib/qr";
import { requireStaff } from "@/lib/rbac";
import { checkTotp, hashRecoveryCode, newRecoveryCodes, newTotpSecret, totpUri } from "@/lib/totp";
import { consumeSecondFactor } from "@/server/account-security";

// Zweiter Faktor (TOTP) für das eigene Konto, nur für die Verwaltung.

export type TwoFactorState = {
  error?: string;
  /** Schritt 2: in der App einrichten */
  setup?: { secret: string; uri: string; qr: { size: number; d: string } };
  /** Schritt 3: einmalig angezeigte Wiederherstellungscodes */
  recovery?: string[];
  done?: boolean;
};

export async function twoFactorStatus(): Promise<{ enabled: boolean; recoveryLeft: number }> {
  const user = await requireStaff();
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { totpEnabledAt: true, totpRecovery: true } });
  return { enabled: !!u?.totpEnabledAt, recoveryLeft: u?.totpRecovery.length ?? 0 };
}

/** Passwort des angemeldeten Benutzers prüfen, gebremst wie der Login. */
async function confirmPassword(userId: string, password: string) {
  const attempt = loginThrottle.begin([{ key: `own:${userId}`, rule: PAIR_RULE }]);
  if (!attempt) return { error: "locked" as const };
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) return { error: "wrongPassword" as const };
  return { user: u, attempt };
}

/** Schritt 1: nach dem Passwort ein neues Geheimnis erzeugen. Aktiv wird es erst mit dem ersten richtigen Code. */
export async function startTwoFactor(_p: TwoFactorState, fd: FormData): Promise<TwoFactorState> {
  const user = await requireStaff();
  const t = await getTranslations("security");
  const r = await confirmPassword(user.id, String(fd.get("password") ?? ""));
  if (r.error) return { error: t(r.error) };
  r.attempt.success();
  if (r.user.totpEnabledAt) return { error: t("alreadyEnabled") };
  const secret = newTotpSecret();
  await prisma.user.update({ where: { id: user.id }, data: { totpSecretEnc: encryptSecret(secret), totpLastStep: null } });
  const uri = totpUri(secret, r.user.email);
  return { setup: { secret, uri, qr: qrPath(uri) } };
}

/** Schritt 2: Code aus der App bestätigt die Einrichtung; andere Sitzungen enden. */
export async function confirmTwoFactor(prev: TwoFactorState, fd: FormData): Promise<TwoFactorState> {
  const user = await requireStaff();
  const t = await getTranslations("security");
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { totpSecretEnc: true, totpEnabledAt: true } });
  if (!u?.totpSecretEnc || u.totpEnabledAt) return { error: t("startAgain") };
  const attempt = loginThrottle.begin([{ key: `own:${user.id}`, rule: PAIR_RULE }]);
  if (!attempt) return { ...prev, error: t("locked") };
  const step = checkTotp(decryptSecret(u.totpSecretEnc), String(fd.get("code") ?? ""));
  if (step === null) return { ...prev, error: t("wrongCode") };
  attempt.success();
  const recovery = newRecoveryCodes();
  const revoke = await endOtherSessions(true);
  await prisma.user.update({
    where: { id: user.id },
    data: { totpEnabledAt: new Date(), totpLastStep: step, totpRecovery: recovery.map(hashRecoveryCode), ...revoke },
  });
  await audit(user, "UPDATE", "User", user.id, "Zwei-Faktor-Anmeldung eingerichtet");
  revalidatePath("/settings");
  return { recovery };
}

/** Abschalten nur mit Passwort und Code (oder Wiederherstellungscode). */
export async function disableTwoFactor(_p: TwoFactorState, fd: FormData): Promise<TwoFactorState> {
  const user = await requireStaff();
  const t = await getTranslations("security");
  const r = await confirmPassword(user.id, String(fd.get("password") ?? ""));
  if (r.error) return { error: t(r.error) };
  if (!r.user.totpEnabledAt) return { done: true };
  if (!(await consumeSecondFactor(r.user, String(fd.get("code") ?? "")))) return { error: t("wrongCode") };
  r.attempt.success();
  await prisma.user.update({ where: { id: user.id }, data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, totpRecovery: [] } });
  await audit(user, "UPDATE", "User", user.id, "Zwei-Faktor-Anmeldung abgeschaltet");
  revalidatePath("/settings");
  return { done: true };
}
