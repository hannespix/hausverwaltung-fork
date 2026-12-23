import { prisma } from "@/lib/prisma";
import { ApiWriteError } from "@/lib/api-write";
import { scoreApplicant } from "@/lib/applicants";
import { captureByRules } from "@/lib/capture";
import { contractHints, noticeDates, readContractByRules } from "@/lib/contract-reader";
import { compareOffers, damageKind } from "@/lib/damage";
import { LAW_STAND } from "@/lib/law-changes";
import { loadAnomalies, loadEnergy, loadInvoiceChecks, loadLaws, loadPlans, loadPortfolio } from "@/server/insights";
import { loadUnitDossier } from "@/server/unit-dossier";

// Auswertungen für REST (/api/v1/insights/{name}) und MCP. Alle nur lesend, gleiche Rechenwege wie die Seiten.
type Args = Record<string, unknown>;
type Insight = { description: string; params: Record<string, string>; required?: string[]; run: (tenantId: string, a: Args) => Promise<unknown> };

const text = (a: Args, k: string) => {
  const v = String(a[k] ?? "").replace(/\r\n?/g, "\n").trim();
  if (!v) throw new ApiWriteError(`${k} erforderlich`, 400);
  return v.slice(0, 200_000);
};

export const INSIGHTS: Record<string, Insight> = {
  portfolio_analysis: {
    description: "Portfolio je Mietobjekt: Jahresmiete, Miete je m², Leerstand, Überschuss, Nettorendite, Rückstand und Risiken (Code mit Werten), dazu Summen.",
    params: {}, run: (t) => loadPortfolio(t),
  },
  anomalies: {
    description: "Auffälligkeiten: Kostensprünge, fehlende Kosten, über Durchschnitt, Verbrauchssprünge, Nullverbrauch, hohe Reparaturkosten, wiederholte Schäden. level 2 = dringend.",
    params: { propertyId: "optional: nur ein Objekt" }, run: (t, a) => loadAnomalies(t, new Date(), a.propertyId ? String(a.propertyId) : undefined),
  },
  invoice_checks: {
    description: "Eingangsrechnungen geprüft: doppelt, neue Bankverbindung, Abweichung vom Angebot, vom Vorjahr und von der letzten Rechnung der Firma.",
    params: {}, run: (t) => loadInvoiceChecks(t),
  },
  maintenance_plan: {
    description: "Vorausschauende Instandhaltung je Objekt: Bauteile mit Fälligkeit und geschätzten Kosten, Kosten je Jahr für zehn Jahre, Überfälliges.",
    params: { propertyId: "optional: nur ein Objekt" }, run: async (t, a) => (await loadPlans(t)).filter((p) => !a.propertyId || p.id === a.propertyId),
  },
  energy_report: {
    description: "Energie je Objekt für ein Jahr: kWh, kWh/m², CO₂ mit Vermieteranteil, Entwicklung, Einsparmöglichkeiten.",
    params: { year: "optional: Jahr (Standard: Vorjahr)" },
    run: (t, a) => { const y = Number(a.year); return loadEnergy(t, y >= 2000 && y <= 2100 ? y : new Date().getUTCFullYear() - 1); },
  },
  law_changes: {
    description: "Rechtsänderungen (Deutschland) mit Fundstelle und den betroffenen Objekten samt Erledigt-Stand.",
    params: {}, run: async (t) => ({ stand: LAW_STAND, laws: await loadLaws(t) }),
  },
  list_applicants: {
    description: "Bewerbungen für eine Einheit, nach sachlicher Passung sortiert (Einkommen, Personenzahl, Einzug, Unterlagen). Keine Auswahlentscheidung treffen, nur vorbereiten.",
    params: { unitId: "Einheit-ID" }, required: ["unitId"],
    run: async (t, a) => {
      const now = new Date();
      const unitId = text(a, "unitId");
      const d = await loadUnitDossier(t, unitId, now);
      if (!d) throw new ApiWriteError("Einheit nicht gefunden", 404);
      const l = d.listing;
      const warm = l.rentCold != null ? l.rentCold + (l.prepayment ?? 0) : null;
      const list = await prisma.applicant.findMany({ where: { tenantId: t, unitId }, omit: { tenantId: true } });
      return list.map((x) => { const y = { ...x, netIncome: x.netIncome == null ? null : Number(x.netIncome) }; return { ...y, ...scoreApplicant(y, { warm, area: l.area, free: l.availableFrom ?? (d.current ? null : now) }) }; }).sort((x, y) => y.score - x.score);
    },
  },
  compare_offers: {
    description: "Angebote eines Tickets vergleichen: Rang, Preisabstand, fehlende Leistungen, Termin, Gewährleistung; dazu die erkannte Schadensart.",
    params: { ticketId: "Ticket-ID" }, required: ["ticketId"],
    run: async (t, a) => {
      const ticket = await prisma.ticket.findFirst({ where: { id: text(a, "ticketId"), tenantId: t }, select: { title: true, description: true, offers: true } });
      if (!ticket) throw new ApiWriteError("Ticket nicht gefunden", 404);
      return { damageKind: damageKind(`${ticket.title} ${ticket.description ?? ""}`), offers: compareOffers(ticket.offers.map((o) => ({ id: o.id, company: o.company, amount: Number(o.amount), items: o.items, startDate: o.startDate, warrantyYears: o.warrantyYears, fixedPrice: o.fixedPrice, accepted: o.accepted }))) };
    },
  },
  read_contract: {
    description: "Vertragstext auswerten, ohne zu speichern: Laufzeit, Frist, Miete, Kaution, Klauseln mit Fundstelle, rechtliche Hinweise, letzter Kündigungstag.",
    params: { text: "Vertragstext" }, required: ["text"],
    run: async (_t, a) => { const d = readContractByRules(text(a, "text")); return { ...d, hints: contractHints(d), ...noticeDates(d, new Date()) }; },
  },
  analyse_note: {
    description: "Telefonnotiz oder Besprechung auswerten, ohne zu speichern: Betreff, Kategorie, Priorität, Aufgaben mit Fristen. Danach z. B. create_ticket und create_task.",
    params: { text: "Mitschrift" }, required: ["text"], run: async (_t, a) => captureByRules(text(a, "text"), new Date()),
  },
};
