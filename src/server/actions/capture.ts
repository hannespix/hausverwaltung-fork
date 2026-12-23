"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getTranslations } from "next-intl/server";
import { damageKind } from "@/lib/damage";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { captureByRules, matchContact, type CaptureResult } from "@/lib/capture";
import { readDate, iso } from "@/lib/text-read";
import { readText } from "@/server/ai-read";
import { sanitizeMailHtml } from "@/server/mail-sanitize";
import { dayOrTime, orNull, str } from "@/server/intake";

// Telefonnotiz, Besprechung oder E-Mail → Vorgang, Notiz und Aufgaben.

const short = (max: number) => z.string().nullish().transform((s) => (s ?? "").trim().slice(0, max));
const captureSchema = z.object({
  title: short(120), summary: short(4000),
  category: z.enum(["STOERUNG", "SCHADEN", "WARTUNG", "RECHNUNG", "VERTRAG", "SONSTIGES"]).catch("SONSTIGES"),
  priority: z.enum(["NIEDRIG", "MITTEL", "HOCH"]).catch("MITTEL"),
  tasks: z.array(z.object({ title: short(200), due: z.string().nullish().transform((s) => { const d = readDate(s); return d ? iso(d) : ""; }) })).nullish().transform((l) => (l ?? []).filter((t) => t.title).slice(0, 15)),
});
export type CaptureState = { error?: string; result?: CaptureResult & { source: "KI" | "REGELN"; failed: boolean; contact: { id: string; name: string } | null; propertyId: string; unitId: string } };

const personName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
async function contacts(tenantId: string, now: Date) {
  const list = await prisma.person.findMany({
    where: { tenantId },
    select: { id: true, firstName: true, lastName: true, phone: true, renters: { select: { lease: { select: { startDate: true, endDate: true, unit: { select: { id: true, label: true, building: { select: { propertyId: true } } } } } } } } },
  });
  return list.map((p) => {
    const l = p.renters.map((r) => r.lease).filter((x) => x.startDate <= now && (!x.endDate || x.endDate >= now))[0];
    return { id: p.id, name: personName(p), phone: p.phone, unitId: l?.unit.id ?? null, propertyId: l?.unit.building.propertyId ?? null, unitLabel: l?.unit.label ?? null };
  });
}

export async function analyseCapture(_p: CaptureState, fd: FormData): Promise<CaptureState> {
  const user = await requireWriter();
  const text = str(fd, "text", 40_000);
  if (text.length < 5) return { error: "Bitte zuerst Text eingeben oder diktieren" };
  const now = new Date();
  const r = await readText(user.tenantId, {
    useAi: fd.get("useAi") === "on", text, schema: captureSchema, rules: () => captureByRules(text, now),
    instruction: `Fasse die Telefonnotiz oder Besprechung zusammen. Heute ist ${now.toISOString().slice(0, 10)}. JSON: {"title": kurzer Betreff, "summary": sachliche Zusammenfassung mit Beschlüssen in Stichpunkten, "category": STOERUNG|SCHADEN|WARTUNG|RECHNUNG|VERTRAG|SONSTIGES, "priority": NIEDRIG|MITTEL|HOCH (HOCH nur bei Gefahr, Wasser, Gas, Strom, Heizungsausfall), "tasks": [{"title": Aufgabe mit Zuständigem, "due": Datum oder null}]}`,
  });
  const c = matchContact(text, await contacts(user.tenantId, now));
  // ohne KI wäre der Betreff der halbe erste Satz: bei erkanntem Schaden lieber „Heizung und Warmwasser, EG rechts“
  const kind = damageKind(text);
  if (r.source === "REGELN" && kind !== "SONST") r.data.title = [(await getTranslations("damageKind"))(kind), c?.unitLabel].filter(Boolean).join(", ");
  return { result: { ...r.data, title: r.data.title || text.slice(0, 80), source: r.source, failed: r.failed, contact: c && { id: c.id, name: c.name }, propertyId: c?.propertyId ?? "", unitId: c?.unitId ?? "" } };
}

export type SaveCaptureState = { error?: string; href?: string };
export async function saveCapture(_p: SaveCaptureState, fd: FormData): Promise<SaveCaptureState> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const r = captureSchema.safeParse({ title: str(fd, "title"), summary: str(fd, "summary", 4000), category: str(fd, "category"), priority: str(fd, "priority") });
  if (!r.success || !r.data.title) return { error: "Bitte einen Betreff angeben" };
  const unit = str(fd, "unitId") ? await prisma.unit.findFirst({ where: { id: str(fd, "unitId"), tenantId }, select: { id: true, building: { select: { propertyId: true } } } }) : null;
  const property = unit ? { id: unit.building.propertyId } : str(fd, "propertyId") ? await prisma.property.findFirst({ where: { id: str(fd, "propertyId"), tenantId }, select: { id: true } }) : null;
  const person = str(fd, "personId") ? await prisma.person.findFirst({ where: { id: str(fd, "personId"), tenantId }, select: { id: true, firstName: true, lastName: true, phone: true } }) : null;
  const tasks = fd.getAll("task").map((v) => String(v)).flatMap((i) => { const title = str(fd, `taskTitle${i}`, 200); return title ? [{ tenantId, title, dueDate: dayOrTime(str(fd, `taskDue${i}`)), propertyId: property?.id ?? null }] : []; });
  let href: string;
  if (fd.get("target") === "note") {
    const lines = r.data.summary.split("\n").map((l) => l.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")).map((l) => `<p>${l || "<br>"}</p>`).join("");
    const n = await prisma.note.create({ data: { tenantId, title: r.data.title, body: sanitizeMailHtml(lines), propertyId: property?.id ?? null, unitId: unit?.id ?? null, personId: person?.id ?? null, author: user.name ?? null } });
    await audit(user, "CREATE", "Note", n.id, r.data.title);
    href = "/notes";
  } else {
    const who = person ? `Gemeldet von ${personName(person)}${person.phone ? ` (${person.phone})` : ""}\n\n` : "";
    const t = await prisma.ticket.create({ data: { tenantId, title: r.data.title, description: orNull(who + r.data.summary), category: r.data.category, priority: r.data.priority, propertyId: property?.id ?? null, unitId: unit?.id ?? null, assigneeId: user.homeTenantId === tenantId ? user.id : null } });
    await audit(user, "CREATE", "Ticket", t.id, r.data.title);
    href = `/tickets/${t.id}`;
  }
  if (tasks.length) await prisma.task.createMany({ data: tasks });
  revalidatePath("/", "layout");
  return { href };
}

/** Aus einer eingegangenen E-Mail einen Vorgang machen; übernommene Anhänge wandern mit. */
export async function ticketFromMail(_p: SaveCaptureState, fd: FormData): Promise<SaveCaptureState> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const m = await prisma.inboundEmail.findFirst({ where: { id: str(fd, "id"), tenantId }, include: { attachments: { select: { documentId: true } } } });
  if (!m) return { error: "E-Mail nicht gefunden" };
  if (m.ticketId) return { href: `/tickets/${m.ticketId}` };
  const now = new Date();
  const text = `${m.subject ? `${m.subject}.\n` : ""}${m.body}`;
  const r = captureByRules(text, now);
  const list = await contacts(tenantId, now);
  const c = (m.personId ? list.find((x) => x.id === m.personId) : null) ?? matchContact(text, list);
  const contractor = await prisma.contractor.findFirst({ where: { tenantId, email: { equals: m.fromAddress, mode: "insensitive" } }, select: { id: true } });
  const title = (m.subject ?? "").replace(/^((re|aw|fwd?|wg):\s*)+/i, "").trim().slice(0, 120) || r.title || "E-Mail";
  const t = await prisma.$transaction(async (tx) => {
    const t = await tx.ticket.create({
      data: { tenantId, title, category: r.category, priority: r.priority, description: `Von ${m.fromName ? `${m.fromName} <${m.fromAddress}>` : m.fromAddress}\n\n${m.body}`.slice(0, 20_000), propertyId: c?.propertyId ?? null, unitId: c?.unitId ?? null, contractorId: contractor?.id ?? null },
    });
    await tx.inboundEmail.update({ where: { id: m.id }, data: { ticketId: t.id } });
    const docs = m.attachments.flatMap((a) => a.documentId ?? []);
    if (docs.length) await tx.document.updateMany({ where: { id: { in: docs }, tenantId, ticketId: null }, data: { ticketId: t.id } });
    return t;
  });
  await audit(user, "CREATE", "Ticket", t.id, `aus E-Mail: ${title}`);
  revalidatePath("/", "layout");
  return { href: `/tickets/${t.id}` };
}
