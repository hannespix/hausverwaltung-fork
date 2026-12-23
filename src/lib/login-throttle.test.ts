import { describe, expect, it } from "vitest";
import { ACCOUNT_RULE, clientAddress, LoginThrottle, PAIR_RULE } from "./login-throttle";

const MIN = 60_000;
const pair = [{ key: "a|1", rule: PAIR_RULE }];

describe("LoginThrottle", () => {
  it("fünf Fehlversuche frei, dann 1, 2, 4 … höchstens 15 Minuten Wartezeit", () => {
    const t = new LoginThrottle();
    let now = 0;
    for (let i = 0; i < 5; i++) expect(t.begin(pair, now)).not.toBeNull();
    for (const wait of [1, 2, 4, 8, 15, 15]) {
      expect(t.begin(pair, now + wait * MIN - 1)).toBeNull();
      now += wait * MIN;
      expect(t.begin(pair, now)).not.toBeNull();
    }
  });

  it("abgewiesene Versuche verlängern die Wartezeit nicht", () => {
    const t = new LoginThrottle();
    for (let i = 0; i < 5; i++) t.begin(pair, 0);
    for (let s = 1; s < 60; s++) expect(t.begin(pair, s * 1000)).toBeNull();
    expect(t.begin(pair, MIN)).not.toBeNull();
  });

  it("gleichzeitige Versuche: nur fünf kommen durch", () => {
    const t = new LoginThrottle();
    expect(Array.from({ length: 60 }, () => t.begin(pair, 0)).filter(Boolean)).toHaveLength(5);
  });

  it("Erfolg setzt den eigenen Zähler zurück, undo nur den einen Versuch", () => {
    const t = new LoginThrottle();
    for (let i = 0; i < 4; i++) t.begin(pair, 0);
    t.begin(pair, 0)!.success();
    for (let i = 0; i < 4; i++) t.begin(pair, 0);
    t.begin(pair, 0)!.undo(); // Passwort stimmte, Code fehlt noch: zählt nicht, setzt aber auch nichts zurück
    expect(t.begin(pair, 0)).not.toBeNull();
    expect(t.begin(pair, 0)).toBeNull();
  });

  it("andere Adresse ist nicht gesperrt, das Konto insgesamt höchstens fünf Minuten", () => {
    const t = new LoginThrottle();
    const from = (ip: number) => [{ key: `a|${ip}`, rule: PAIR_RULE }, { key: "a", rule: ACCOUNT_RULE }];
    for (let i = 0; i < 5; i++) t.begin(from(1), 0);
    expect(t.begin(from(1), 0)).toBeNull();
    let now = 0;
    for (let i = 2; i < 200; i++) if (!t.begin(from(i), now)) now += 5 * MIN;
    t.begin(from(500), now);
    expect(t.begin(from(501), now + 5 * MIN)).not.toBeNull();
  });

  it("nach einer Stunde Ruhe vergessen", () => {
    const t = new LoginThrottle();
    for (let i = 0; i < 5; i++) t.begin(pair, 0);
    for (let i = 0; i < 4; i++) expect(t.begin(pair, 61 * MIN)).not.toBeNull();
  });
});

describe("clientAddress", () => {
  it("letzter Eintrag zählt, vorangestellte sind frei erfunden", () => {
    expect(clientAddress(new Headers({ "x-forwarded-for": "1.1.1.1, 203.0.113.7" }))).toBe("203.0.113.7");
    expect(clientAddress(new Headers())).toBe("unbekannt");
  });
});
