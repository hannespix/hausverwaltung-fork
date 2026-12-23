import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  tenant: vi.fn(),
  payment: vi.fn(),
  mandate: vi.fn(),
  account: vi.fn(),
  charge: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { tenantId: "house", role: "VERWALTER" } }) }));
vi.mock("@/lib/acting-tenant", () => ({ actingTenantId: async () => "house" }));
vi.mock("@/lib/rbac", () => ({ roleAllows: () => true, WRITE_ROLES: [] }));
vi.mock("@/lib/tenant-currency", () => ({ getTenantCurrency: async () => (await db.tenant()).currency }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  tenant: { findUnique: db.tenant },
  payment: { findMany: db.payment },
  sepaMandate: { findMany: db.mandate },
  account: { findFirst: db.account },
  charge: { findMany: db.charge },
} }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

import { GET as datev } from "./datev/route";
import { GET as sepa } from "./sepa/route";

const req = () => new Request("http://x/api/export/sepa");

describe("EUR-only export routes", () => {
  beforeEach(() => {
    db.payment.mockResolvedValue([]);
    db.mandate.mockResolvedValue([]);
  });
  afterEach(() => vi.resetAllMocks());

  it.each([datev, sepa])("blocks direct export requests for CZK before loading payment data", async (exportRoute) => {
    db.tenant.mockResolvedValue({ name: "Test", currency: "CZK" });
    const response = await exportRoute(req());
    expect(response.status).toBe(403);
    expect(response.headers.get("Content-Disposition")).toBeNull();
    expect(db.payment).not.toHaveBeenCalled();
    expect(db.mandate).not.toHaveBeenCalled();
  });

  it("keeps the existing EUR download available", async () => {
    db.tenant.mockResolvedValue({ name: "Test", currency: "EUR" });
    const response = await datev();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain("attachment");
  });

  it("SEPA: ohne Gläubigerangaben Meldung statt Datei, vollständig kommt die Datei", async () => {
    db.tenant.mockResolvedValue({ name: "Test", currency: "EUR" });
    const refused = await sepa(req());
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("problem.creditorId");

    const person = { firstName: "Eva", lastName: "Beck", iban: null, accountHolder: null };
    db.tenant.mockResolvedValue({ name: "Test", currency: "EUR", sepaCreditorId: "DE98ZZZ09999999999", sepaAccountId: "a" });
    db.account.mockResolvedValue({ id: "a", name: "Konto", iban: "DE89 3704 0044 0532 0130 00" });
    expect((await sepa(req())).status).toBe(409); // kein Mandat, nichts einzuziehen
    db.mandate.mockResolvedValue([{ personId: "p", iban: "DE89370400440532013000", mandateRef: "M1", signedDate: new Date("2024-01-05"), active: true, person }]);
    db.charge.mockResolvedValue([{ id: "c", amount: 700, period: new Date("2025-01-01"), dueDate: new Date("2025-01-03"), payments: [{ amount: 200 }], areaAllocation: null,
      lease: { id: "l", renters: [{ personId: "p" }], unit: { label: "EG", building: { property: { name: "Haus" } } } } }]);
    const file = await sepa(req());
    expect(file.status).toBe(200);
    expect(file.headers.get("Content-Disposition")).toContain("attachment");
    expect(await file.text()).toContain("<InstdAmt Ccy=\"EUR\">500.00</InstdAmt>");
  });
});
