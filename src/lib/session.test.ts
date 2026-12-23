import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const { SessionRenewal, sessionRevoked } = await import("./session");

describe("sessionRevoked", () => {
  const at = new Date("2026-12-01T10:00:00Z");
  it("ohne Widerruf gültig", () => expect(sessionRevoked(null, undefined)).toBe(false));
  it("vor dem Widerruf angemeldet: beendet", () => expect(sessionRevoked(at, at.getTime() - 1)).toBe(true));
  it("danach (oder in derselben Millisekunde) angemeldet: gültig", () => {
    expect(sessionRevoked(at, at.getTime())).toBe(false);
    expect(sessionRevoked(at, at.getTime() + 1)).toBe(false);
  });
  it("altes Token ohne Anmeldezeit: jeder Widerruf beendet es", () => expect(sessionRevoked(at, undefined)).toBe(true));
});

describe("SessionRenewal (eigene Passwortänderung)", () => {
  it("nur mit einer Kennung vom Server und nur einmal", () => {
    const r = new SessionRenewal();
    const id = r.issue();
    expect(r.redeem("geraten", "u", 1)).toBe(false);
    expect(r.redeem(undefined, "u", 1)).toBe(false);
    expect(r.redeem(id, "u", 1)).toBe(true);
    expect(r.redeem(id, "u", 1)).toBe(false);
  });
  it("das abgelöste Token gilt nur kurz weiter, andere Sitzungen gar nicht", () => {
    const r = new SessionRenewal();
    r.redeem(r.issue(), "u", 1, 1000);
    expect(r.justReplaced("u", 1, 5000)).toBe(true);
    expect(r.justReplaced("u", 2, 5000)).toBe(false);
    expect(r.justReplaced("u", 1, 12_000)).toBe(false);
  });
});
