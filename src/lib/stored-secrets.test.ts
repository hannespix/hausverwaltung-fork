import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })) }));
vi.mock("@/lib/prisma", () => ({ prisma: { tenant: db } }));
import { encryptSecret } from "./crypto";
import { encryptStoredSecrets, readSecret } from "./stored-secrets";

describe("gespeicherte Zugangsdaten", () => {
  beforeEach(() => vi.clearAllMocks());
  it("liest verschlüsselte Werte und alten Klartext", () => {
    expect(readSecret(encryptSecret("geheim"))).toBe("geheim");
    expect(readSecret("alter Klartext")).toBe("alter Klartext");
    expect(readSecret(null)).toBeNull();
    expect(readSecret("")).toBeNull();
  });
  it("nicht entschlüsselbar: null statt Absturz oder Geheimtext als Passwort", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(readSecret("v1:kaputt")).toBeNull();
    log.mockRestore();
  });
  it("stellt nur Klartext um und überschreibt keinen neueren Wert", async () => {
    db.findMany.mockResolvedValue([{ id: "t", aiApiKey: encryptSecret("a"), smtpPassword: "klar", imapPassword: null }]);
    expect(await encryptStoredSecrets()).toBe(1);
    const [arg] = db.updateMany.mock.calls[0] as unknown as [{ where: object; data: { smtpPassword: string } }];
    expect(arg.where).toEqual({ id: "t", smtpPassword: "klar" });
    expect(readSecret(arg.data.smtpPassword)).toBe("klar");
  });
});
