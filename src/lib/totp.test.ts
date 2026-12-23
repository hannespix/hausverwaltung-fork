import { describe, expect, it } from "vitest";
import { base32, checkTotp, hashRecoveryCode, hotp, newRecoveryCodes, newTotpSecret, totpUri, unbase32 } from "./totp";

// Geheimnis der Testvektoren aus RFC 6238, Anhang B (SHA-1)
const RFC = base32(Buffer.from("12345678901234567890"));

describe("TOTP (RFC 6238)", () => {
  it.each([
    [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
    [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"],
  ])("Testvektor T = %i", (t, code) => expect(hotp(RFC, Math.floor(t / 30), 8)).toBe(code));

  it.each(["755224", "287082", "359152", "969429", "338314"].map((c, i) => [i, c] as const))("HOTP-Testvektor %i (RFC 4226)", (i, c) =>
    expect(hotp(RFC, i)).toBe(c));

  it("Base32 hin und zurück, Leerzeichen und Kleinschreibung egal", () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32(unbase32(s))).toBe(s);
    expect(unbase32(s.toLowerCase().replace(/(.{4})/g, "$1 "))).toEqual(unbase32(s));
    expect(base32(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
  });

  it("ein Schritt Abweichung gilt, zwei nicht", () => {
    const now = 1_800_000_000_000;
    const step = now / 30_000;
    for (const d of [-1, 0, 1]) expect(checkTotp(RFC, hotp(RFC, step + d), now)).toBe(step + d);
    for (const d of [-2, 2]) expect(checkTotp(RFC, hotp(RFC, step + d), now)).toBeNull();
  });

  it("derselbe oder ein älterer Code gilt kein zweites Mal", () => {
    const now = 1_800_000_000_000;
    const step = now / 30_000;
    expect(checkTotp(RFC, hotp(RFC, step), now, step - 1)).toBe(step);
    expect(checkTotp(RFC, hotp(RFC, step), now, step)).toBeNull();
    expect(checkTotp(RFC, hotp(RFC, step - 1), now, step)).toBeNull();
  });

  it("nur sechs Ziffern, Leerzeichen erlaubt", () => {
    const now = 1_800_000_000_000;
    const c = hotp(RFC, now / 30_000);
    expect(checkTotp(RFC, `${c.slice(0, 3)} ${c.slice(3)}`, now)).not.toBeNull();
    for (const bad of ["", "12345", "abcdef", `${c}0`]) expect(checkTotp(RFC, bad, now)).toBeNull();
  });

  it("Wiederherstellungscodes: zehn verschiedene, Schreibweise egal", () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^([A-Z2-7]{4}-){3}[A-Z2-7]{4}$/);
    expect(hashRecoveryCode(codes[0].toLowerCase().replace(/-/g, " "))).toBe(hashRecoveryCode(codes[0]));
  });

  it("Adresse für die App", () => {
    expect(totpUri("ABC", "a+b@c.de")).toBe("otpauth://totp/HaVeWa:a%2Bb%40c.de?secret=ABC&issuer=HaVeWa");
  });
});
