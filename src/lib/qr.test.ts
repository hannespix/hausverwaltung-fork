import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { qrMatrix, qrPath } from "./qr";

const text = (n: number) => "otpauth://totp/".padEnd(n, "HaVeWa7");

describe("QR-Code", () => {
  // Prüfsummen von Mustern, die beim Schreiben mit einem fremden Leser (jsQR) für alle Längen 1–271 gelesen wurden
  it.each([
    [20, 25, "0a73884015406400"],
    [120, 41, "289b849905f78f2e"],
    [260, 57, "ab7129c23cf561ae"],
  ])("%i Zeichen: %i Felder Kantenlänge, Muster unverändert", (n, size, sum) => {
    const m = qrMatrix(text(n));
    expect(m).toHaveLength(size);
    expect(createHash("sha256").update(m.map((r) => r.map((x) => (x ? 1 : 0)).join("")).join("\n")).digest("hex").slice(0, 16)).toBe(sum);
  });

  it("zu lang wird abgelehnt, der Pfad hat vier Felder Rand", () => {
    expect(() => qrMatrix("x".repeat(272))).toThrow();
    expect(qrPath("x").size).toBe(21 + 8);
    expect(qrPath("x").d).toMatch(/^M4 4h1v1h-1z/);
  });
});
