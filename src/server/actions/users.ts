"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole, assignableRoles, canDeleteUser } from "@/lib/rbac";
import { endOtherSessions } from "@/auth";
import { newPassword } from "@/lib/password";
import { emailTaken } from "@/server/account-security";
import { audit } from "@/lib/audit";
import { userCreateSchema, userEditSchema, type ActionState } from "@/lib/schemas";

const MANAGE_ROLES = ["VERWALTER"] as const; // ADMIN ist via roleAllows immer dabei

export async function createUser(_p: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireRole([...MANAGE_ROLES]);
  const r = userCreateSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Ungültige Eingabe" };
  const { name, email, password, role, personId } = r.data;

  // Rolle muss für den Ersteller zulässig sein.
  if (!assignableRoles(actor.role).includes(role)) {
    return { error: "Für diese Rolle fehlt die Berechtigung." };
  }

  // E-Mail global eindeutig.
  if (await emailTaken(email)) return { error: "E-Mail-Adresse bereits vergeben." };

  // Verknüpfte Person muss zum Mandanten gehören.
  if (personId) {
    const person = await prisma.person.findFirst({
      where: { id: personId, tenantId: actor.tenantId },
      select: { id: true },
    });
    if (!person) return { error: "Person nicht gefunden." };
  }

  const created = await prisma.user.create({
    data: {
      tenantId: actor.tenantId,
      name,
      email,
      role,
      personId: personId ?? null,
      passwordHash: await bcrypt.hash(password, 10),
    },
  });
  await audit(actor, "CREATE", "User", created.id, `${name} (${role})`);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateUser(_p: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireRole([...MANAGE_ROLES]);
  const id = String(fd.get("id") ?? "");
  const r = userEditSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Ungültige Eingabe" };
  const { name, email, role, personId } = r.data;

  const target = await prisma.user.findFirst({
    where: { id, tenantId: actor.tenantId },
    select: { id: true, role: true },
  });
  if (!target) return { error: "Benutzer nicht gefunden." };

  // Actor muss sowohl die bisherige als auch die neue Rolle verwalten dürfen.
  // Ausnahme: die unveränderte Rolle ist immer zulässig (z. B. eigenes Profil).
  const canManage = target.id === actor.id || assignableRoles(actor.role).includes(target.role);
  const roleOk = role === target.role || assignableRoles(actor.role).includes(role);
  if (!canManage || !roleOk) {
    return { error: "Für diese Rolle fehlt die Berechtigung." };
  }

  // E-Mail global eindeutig (außer beim Nutzer selbst).
  if (await emailTaken(email, target.id)) return { error: "E-Mail-Adresse bereits vergeben." };

  if (personId) {
    const person = await prisma.person.findFirst({
      where: { id: personId, tenantId: actor.tenantId },
      select: { id: true },
    });
    if (!person) return { error: "Person nicht gefunden." };
  }

  await prisma.user.update({
    where: { id: target.id },
    // Rollenwechsel beendet die Sitzungen des Benutzers
    data: { name, email, role, personId: personId ?? null, ...(role !== target.role ? { sessionsRevokedAt: new Date() } : {}) },
  });
  await audit(actor, "UPDATE", "User", target.id, `${name} (${role})`);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function resetPassword(_p: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireRole([...MANAGE_ROLES]);
  const id = String(fd.get("id") ?? "");
  const password = String(fd.get("password") ?? "");
  const pw = newPassword.safeParse(password);
  if (!pw.success) return { error: pw.error.issues[0].message };

  const target = await prisma.user.findFirst({
    where: { id, tenantId: actor.tenantId },
    select: { id: true, role: true, name: true },
  });
  if (!target) return { error: "Benutzer nicht gefunden." };
  // Eigenes Passwort oder eine vom Actor verwaltbare Rolle.
  if (target.id !== actor.id && !assignableRoles(actor.role).includes(target.role)) {
    return { error: "Keine Berechtigung." };
  }
  const revoke = await endOtherSessions(target.id === actor.id);
  await prisma.user.update({ where: { id: target.id }, data: { passwordHash: await bcrypt.hash(password, 10), ...revoke } });
  await audit(actor, "UPDATE", "User", target.id, `Passwort zurückgesetzt: ${target.name}`);
  return { ok: true };
}

/** Zweiten Faktor eines Benutzers entfernen (Handy und Wiederherstellungscodes verloren). */
export async function resetTwoFactor(_p: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireRole([...MANAGE_ROLES]);
  const target = await prisma.user.findFirst({
    where: { id: String(fd.get("id") ?? ""), tenantId: actor.tenantId },
    select: { id: true, role: true, name: true },
  });
  if (!target) return { error: "Benutzer nicht gefunden." };
  // Eigenen Faktor nur im Konto mit Passwort und Code abschalten, sonst wäre er mit einer offenen Sitzung wertlos
  if (target.id === actor.id || !assignableRoles(actor.role).includes(target.role)) return { error: "Keine Berechtigung." };
  await prisma.user.update({
    where: { id: target.id },
    data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, totpRecovery: [], sessionsRevokedAt: new Date() },
  });
  await audit(actor, "UPDATE", "User", target.id, `Zwei-Faktor-Anmeldung zurückgesetzt: ${target.name}`);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteUser(fd: FormData): Promise<void> {
  const actor = await requireRole([...MANAGE_ROLES]);
  const id = String(fd.get("id") ?? "");
  const target = await prisma.user.findFirst({
    where: { id, tenantId: actor.tenantId },
    select: { id: true, role: true, name: true },
  });
  if (!target) return;
  if (!canDeleteUser(actor, target.role, target.id)) return; // stille Ablehnung

  await prisma.user.delete({ where: { id: target.id } });
  await audit(actor, "DELETE", "User", target.id, target.name);
  revalidatePath("/", "layout");
}
