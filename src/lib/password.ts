import { z } from "zod";

/** Neue Passwörter; bestehende kürzere bleiben gültig, bis sie geändert werden. */
export const MIN_PASSWORD = 12;
export const PASSWORD_TOO_SHORT = `Passwort zu kurz (mindestens ${MIN_PASSWORD} Zeichen).`;
/** bcrypt wertet nur 72 Byte aus: längere Eingaben ablehnen statt still abschneiden */
export const newPassword = z
  .string()
  .min(MIN_PASSWORD, PASSWORD_TOO_SHORT)
  .refine((p) => new TextEncoder().encode(p).length <= 72, "Passwort zu lang (höchstens 72 Zeichen).");

/** Schreibweise, in der E-Mail-Adressen von Benutzern gespeichert werden. */
export const normalizeEmail = (s: string) => s.trim().toLowerCase();
