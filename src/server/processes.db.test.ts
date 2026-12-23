// Vorgänge gegen die echte Datenbank: Angebote, Terminabstimmung, Bewerbungen, Telefonnotiz, Objektkontrolle, Vertrag,
// Eigentümerbericht. Prüft vor allem: jede Aktion wirkt nur im eigenen Mandanten, und Doppelklicks legen nichts doppelt an.
//   HAVEWA_DB_TEST=1 npx vitest run src/server/processes.db.test.ts
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import de from "../../messages/de.json";

const state = vi.hoisted(() => ({ tenantId: "", userId: "" }));
const user = () => ({ id: state.userId, tenantId: state.tenantId, homeTenantId: state.tenantId, superAdmin: false, role: "ADMIN", name: "Test" });
vi.mock("@/lib/rbac", () => ({ roleAllows: () => true, WRITE_ROLES: [], requireWriter: async () => user(), requireUser: async () => user(), requireStaff: async () => user() }));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "test.local" }) }));
// Texte aus der deutschen Datei, ohne Platzhalter aufzulösen
vi.mock("next-intl/server", () => ({
  getLocale: async () => "de",
  getTranslations: async (ns?: string | { namespace?: string }) => {
    const base = typeof ns === "string" ? ns : ns?.namespace;
    return (k: string) => [...(base ? base.split(".") : []), ...k.split(".")].reduce<unknown>((o, p) => (o as Record<string, unknown>)?.[p], de) ?? k;
  },
}));

const on = process.env.HAVEWA_DB_TEST === "1";
const fd = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x); return f; };

describe.skipIf(!on)("Vorgänge gegen die Datenbank", () => {
  let mine = "", other = "", propertyId = "", unitId = "", ticketId = "";
  const as = (t: string) => { state.tenantId = t; };

  beforeAll(async () => {
    mine = (await prisma.tenant.create({ data: { name: "ZZ Vorgänge-Test" } })).id;
    other = (await prisma.tenant.create({ data: { name: "ZZ Vorgänge-Test fremd" } })).id;
    state.userId = (await prisma.user.create({ data: { tenantId: mine, email: `zz-${mine}@example.org`, name: "Test", passwordHash: "x", role: "ADMIN" } })).id;
    as(mine);
    propertyId = (await prisma.property.create({ data: { tenantId: mine, name: "Testhaus", street: "Testweg 1", zip: "12345", city: "Teststadt" } })).id;
    const b = await prisma.building.create({ data: { tenantId: mine, propertyId, name: "Haus" } });
    unitId = (await prisma.unit.create({ data: { tenantId: mine, buildingId: b.id, label: "1. OG", area: 60 } })).id;
    ticketId = (await prisma.ticket.create({ data: { tenantId: mine, propertyId, unitId, title: "Heizung kalt" } })).id;
  });
  afterAll(async () => {
    for (const id of [mine, other].filter(Boolean)) await (await import("./delete-tenant")).deleteTenantData(id);
    await prisma.$disconnect();
  });

  it("Angebot: Zahl deutsch gelesen, Annahme setzt genau eines und den Vorgang in Arbeit; fremder Mandant bleibt außen vor", async () => {
    const { saveOffer, acceptOffer, deleteOffer } = await import("./actions/offers");
    expect(await saveOffer({}, fd({ ticketId, company: "A", amount: "1.450,00" }))).toEqual({ ok: true });
    expect(await saveOffer({}, fd({ ticketId, company: "B", amount: "1190" }))).toEqual({ ok: true });
    expect((await saveOffer({}, fd({ ticketId, company: "C", amount: "abc" }))).error).toBeTruthy();
    const [a, b] = await prisma.offer.findMany({ where: { ticketId }, orderBy: { company: "asc" } });
    expect([Number(a.amount), Number(b.amount)]).toEqual([1450, 1190]);
    as(other);
    await acceptOffer(fd({ id: a.id }));
    await deleteOffer(fd({ id: b.id }));
    expect((await saveOffer({}, fd({ ticketId, company: "X", amount: "1" }))).error).toBe("Vorgang nicht gefunden");
    as(mine);
    expect(await prisma.offer.count({ where: { ticketId, accepted: false } })).toBe(2);
    await acceptOffer(fd({ id: a.id }));
    await acceptOffer(fd({ id: b.id }));
    expect((await prisma.offer.findMany({ where: { ticketId, accepted: true } })).map((o) => o.id)).toEqual([b.id]);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } })).status).toBe("IN_ARBEIT");
  });

  it("Terminabstimmung: nur gültiger Link antwortet, zweimal bestätigen legt einen Termin an", async () => {
    const { createPoll, answerPoll, confirmPoll } = await import("./actions/polls");
    const { pollToken } = await import("@/lib/poll-token");
    const r = await createPoll({}, fd({ ticketId, title: "Heizung", durationMin: "60", slot: ["2030-01-07T09:00", "2030-01-08T13:00"], participants: JSON.stringify([{ name: "Eva", email: "", role: "MIETER", required: true }]) }));
    expect(r.error).toBeUndefined();
    const poll = await prisma.appointmentPoll.findFirstOrThrow({ where: { tenantId: mine }, include: { slots: { orderBy: { start: "asc" } }, participants: true } });
    const token = pollToken(poll.participants[0].id);
    expect((await answerPoll({}, fd({ token: `${token}x`, slot: poll.slots[1].id }))).error).toBeTruthy();
    expect(await answerPoll({}, fd({ token, slot: [poll.slots[1].id, "fremder-termin"] }))).toEqual({ ok: true });
    expect((await prisma.pollAnswer.findMany({ where: { participantId: poll.participants[0].id, yes: true } })).map((x) => x.slotId)).toEqual([poll.slots[1].id]);
    as(other);
    expect((await confirmPoll({}, fd({ id: poll.id, slotId: poll.slots[1].id }))).error).toBeTruthy();
    as(mine);
    const both = await Promise.all([1, 2].map(() => confirmPoll({}, fd({ id: poll.id, slotId: poll.slots[1].id }))));
    expect(both.filter((x) => x.ok)).toHaveLength(1);
    expect(await prisma.appointment.count({ where: { tenantId: mine } })).toBe(1);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } })).visitAt?.toISOString()).toBe("2030-01-08T13:00:00.000Z");
    expect((await answerPoll({}, fd({ token, slot: [] }))).error).toBeTruthy();
  });

  it("Bewerbung: aus der Anfrage gelesen, Zusage wird Kontakt, Löschen trifft nur Abgesagte", async () => {
    const { saveApplicant, acceptApplicant, rejectApplicants, purgeApplicants } = await import("./actions/applicants");
    // so schickt der Browser Zeilenenden
    expect(await saveApplicant({}, fd({ unitId, message: "Wir sind zu zweit, Haushaltsnetto 3.900 €.\r\nViele Grüße\r\nEva Beispiel\r\neva@example.org" }))).toEqual({ ok: true });
    expect(await saveApplicant({}, fd({ unitId, lastName: "Muster" }))).toEqual({ ok: true });
    const eva = await prisma.applicant.findFirstOrThrow({ where: { unitId, lastName: "Beispiel" } });
    expect({ ...eva, netIncome: Number(eva.netIncome) }).toMatchObject({ firstName: "Eva", persons: 2, netIncome: 3900, email: "eva@example.org" });
    as(other);
    expect((await saveApplicant({}, fd({ unitId, lastName: "Fremd" }))).error).toBeTruthy();
    await acceptApplicant(fd({ id: eva.id }));
    await purgeApplicants(fd({ id: unitId }));
    as(mine);
    await acceptApplicant(fd({ id: eva.id }));
    await acceptApplicant(fd({ id: eva.id }));
    expect(await prisma.person.count({ where: { tenantId: mine, lastName: "Beispiel", type: "INTERESSENT" } })).toBe(1);
    expect(await rejectApplicants({}, fd({ unitId }))).toMatchObject({ ok: true });
    await purgeApplicants(fd({ id: unitId }));
    expect((await prisma.applicant.findMany({ where: { unitId } })).map((x) => [x.lastName, x.status])).toEqual([["Beispiel", "ZUSAGE"]]);
  });

  it("Telefonnotiz: Vorgang mit Aufgaben, fremde Einheit wird nicht übernommen", async () => {
    const { saveCapture } = await import("./actions/capture");
    const r = await saveCapture({}, fd({ target: "ticket", title: "Rohrbruch", summary: "Wasser im Bad", category: "SCHADEN", priority: "HOCH", unitId, task: ["0", "1"], taskTitle0: "Klempner rufen", taskDue0: "2030-01-02", taskTitle1: "" }));
    const t = await prisma.ticket.findUniqueOrThrow({ where: { id: r.href!.split("/").pop() } });
    expect(t).toMatchObject({ tenantId: mine, propertyId, unitId, priority: "HOCH", category: "SCHADEN" });
    expect((await prisma.task.findMany({ where: { tenantId: mine } })).map((x) => [x.title, x.dueDate?.toISOString().slice(0, 10), x.propertyId])).toEqual([["Klempner rufen", "2030-01-02", propertyId]]);
    as(other);
    const f = await saveCapture({}, fd({ target: "ticket", title: "Fremd", unitId, propertyId }));
    expect(await prisma.ticket.findUniqueOrThrow({ where: { id: f.href!.split("/").pop() } })).toMatchObject({ tenantId: other, unitId: null, propertyId: null });
    as(mine);
  });

  it("Objektkontrolle: Abschluss erst wenn alles geprüft ist, je Mangel ein Vorgang, kein zweites Mal", async () => {
    const { createInspection, saveInspection } = await import("./actions/inspections");
    const r = await createInspection({}, fd({ propertyId, date: "2030-01-10", inspector: "Test" }));
    const id = r.href!.split("/").pop()!;
    const items = await prisma.inspectionItem.findMany({ where: { inspectionId: id }, orderBy: { position: "asc" } });
    expect((await saveInspection({}, fd({ id, finish: "1" }))).error).toMatch(/offen/);
    const all = Object.fromEntries(items.map((x, n) => [`rating-${x.id}`, n === 0 ? "GEFAHR" : "OK"]));
    const before = await prisma.ticket.count({ where: { tenantId: mine } });
    expect(await saveInspection({}, fd({ id, finish: "1", ...all, [`note-${items[0].id}`]: "Stufe locker" }))).toEqual({ ok: true });
    expect((await saveInspection({}, fd({ id, finish: "1", ...all }))).error).toBeTruthy();
    expect(await prisma.ticket.count({ where: { tenantId: mine } })).toBe(before + 1);
    expect(await prisma.ticket.findFirstOrThrow({ where: { tenantId: mine }, orderBy: { createdAt: "desc" } })).toMatchObject({ priority: "HOCH", propertyId });
  });

  it("Vertrag aus Text, Rechtsänderung abhaken, Bauteil eintragen: nur im eigenen Mandanten", async () => {
    const { readContract, linkContract } = await import("./actions/contracts");
    const { toggleLaw, saveComponent } = await import("./actions/planning");
    const r = await readContract({}, fd({ propertyId, text: "Wartungsvertrag\nAuftragnehmer: Aufzug Beispiel GmbH\nDer Vertrag beginnt am 01.01.2025 und endet am 31.12.2030. Die Kündigungsfrist beträgt 3 Monate zum Laufzeitende." }));
    const id = r.href!.split("/").pop()!;
    expect(await prisma.contractReading.findUniqueOrThrow({ where: { id } })).toMatchObject({ propertyId, kind: "DIENSTLEISTUNG" });
    as(other);
    expect((await linkContract({}, fd({ id, title: "Übernommen" }))).ok).not.toBe(true);
    await toggleLaw(fd({ propertyId, lawKey: "cable" }));
    expect((await saveComponent({}, fd({ propertyId, kind: "DACH", year: "2001" }))).ok).not.toBe(true);
    as(mine);
    expect(await prisma.lawCheck.count({ where: { propertyId } })).toBe(0);
    await toggleLaw(fd({ propertyId, lawKey: "cable" }));
    expect(await prisma.lawCheck.count({ where: { propertyId } })).toBe(1);
    await toggleLaw(fd({ propertyId, lawKey: "cable" }));
    expect(await prisma.lawCheck.count({ where: { propertyId } })).toBe(0);
    expect(await saveComponent({}, fd({ propertyId, kind: "DACH", year: "2001" }))).toEqual({ ok: true });
    const { loadPlans } = await import("./insights");
    expect((await loadPlans(mine))[0].plan.parts.find((p) => p.kind === "DACH")).toMatchObject({ year: 2001, due: 2041, assumed: false });
  });

  it("Objekt und Mandant lassen sich löschen, obwohl Vorgang, Dokument und Notiz auf Objekt, Einheit und Vertrag zeigen", async () => {
    const full = async (tenantId: string) => {
      const p = await prisma.property.create({ data: { tenantId, name: "Weg damit", street: "x", zip: "1", city: "x" } });
      const b = await prisma.building.create({ data: { tenantId, propertyId: p.id, name: "x" } });
      const u = await prisma.unit.create({ data: { tenantId, buildingId: b.id, label: "x", area: 1 } });
      const l = await prisma.lease.create({ data: { tenantId, unitId: u.id, startDate: new Date(), rentCold: 1 } });
      const at = { tenantId, propertyId: p.id, unitId: u.id };
      const tk = await prisma.ticket.create({ data: { ...at, title: "x" } });
      const doc = await prisma.document.create({ data: { ...at, leaseId: l.id, ticketId: tk.id, name: "x", mime: "text/plain", size: 1, storageKey: "zz" } });
      const note = await prisma.note.create({ data: { ...at, title: "x", body: "x" } });
      return { p, tk, doc, note };
    };
    const x = await full(mine);
    const { deleteProperty } = await import("./actions/objects");
    await deleteProperty(fd({ id: x.p.id }));
    expect(await prisma.property.count({ where: { id: x.p.id } })).toBe(0);
    expect(await prisma.ticket.findUniqueOrThrow({ where: { id: x.tk.id } })).toMatchObject({ propertyId: null, unitId: null });
    expect(await prisma.document.findUniqueOrThrow({ where: { id: x.doc.id } })).toMatchObject({ propertyId: null, unitId: null, leaseId: null, ticketId: x.tk.id });
    expect(await prisma.note.findUniqueOrThrow({ where: { id: x.note.id } })).toMatchObject({ propertyId: null, unitId: null });
    // falsche Verweise fallen weiterhin auf
    await expect(prisma.ticket.create({ data: { tenantId: mine, title: "x", unitId: "gibt-es-nicht" } })).rejects.toThrow();
    const gone = (await prisma.tenant.create({ data: { name: "ZZ Vorgänge-Test löschen" } })).id;
    await full(gone);
    await (await import("./delete-tenant")).deleteTenantData(gone);
    // nichts mit dieser tenantId bleibt übrig, in keiner Tabelle
    const tables = await prisma.$queryRaw<{ t: string }[]>`select table_name as t from information_schema.columns where column_name = 'tenantId' and table_schema = current_schema()`;
    expect(tables.length).toBeGreaterThan(50);
    for (const { t } of tables) expect(await prisma.$queryRawUnsafe(`select count(*)::int as n from "${t}" where "tenantId" = $1`, gone), t).toEqual([{ n: 0 }]);
  });

  it("Auswertungen zeigen nur den eigenen Bestand", async () => {
    const { INSIGHTS } = await import("./api-insights");
    for (const name of ["portfolio_analysis", "anomalies", "invoice_checks", "maintenance_plan", "energy_report"]) expect(JSON.stringify(await INSIGHTS[name].run(other, {})), name).not.toContain("Testhaus");
    await expect(INSIGHTS.list_applicants.run(other, { unitId })).rejects.toThrow("nicht gefunden");
    await expect(INSIGHTS.compare_offers.run(other, { ticketId })).rejects.toThrow("nicht gefunden");
    expect(await INSIGHTS.compare_offers.run(mine, { ticketId })).toMatchObject({ damageKind: "HEIZUNG", offers: [{ offer: { company: "B" } }, { offer: { company: "A" } }] });
  });
});
