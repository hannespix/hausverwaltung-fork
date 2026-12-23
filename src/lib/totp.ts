import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Zweiter Faktor nach RFC 6238 (TOTP, SHA-1, 6 Stellen, 30 Sekunden): das Format, das alle
// Authenticator-Apps verstehen. Reine Funktionen; Speichern und Entwerten in server/two-factor.

const STEP = 30;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(buf: Uint8Array): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

export function unbase32(s: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of s.toUpperCase().replace(/[^A-Z2-7]/g, "")) {
    value = (value << 5) | ALPHABET.indexOf(c);
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

/** Neues Geheimnis: 160 Bit, wie von RFC 4226 empfohlen. */
export const newTotpSecret = () => base32(randomBytes(20));

/** Einmalcode zu einem Zeitschritt (RFC 4226). */
export function hotp(secret: string, counter: number, digits = 6): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", unbase32(secret)).update(msg).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

/**
 * Code prüfen: Zeitschritt des Codes oder null. Ein Schritt Abweichung ist erlaubt (Uhr geht vor/nach).
 * Schritte bis lastStep gelten als verbraucht, so lässt sich ein mitgelesener Code nicht wiederverwenden.
 */
export function checkTotp(secret: string, code: string, now = Date.now(), lastStep: number | null = null): number | null {
  const given = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(given)) return null;
  const current = Math.floor(now / 1000 / STEP);
  for (const step of [current, current - 1, current + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(hotp(secret, step)), Buffer.from(given))) return step;
  }
  return null;
}

/** Adresse für den QR-Code der Authenticator-App. */
export const totpUri = (secret: string, account: string, issuer = "HaVeWa") =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;

/** Zehn Wiederherstellungscodes mit je 80 Bit, in Vierergruppen zum Abschreiben. */
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => base32(randomBytes(10)).match(/.{4}/g)!.join("-"));

/** Gespeichert wird nur der Hash; Bindestriche, Leerzeichen und Kleinschreibung sind egal. */
export const hashRecoveryCode = (code: string) =>
  createHash("sha256").update(code.toUpperCase().replace(/[^A-Z2-7]/g, "")).digest("hex");
