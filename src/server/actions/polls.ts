"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireWriter, type SessionUser } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { slotTime } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { notifyManagers } from "@/lib/notify";
import { recordTicketUpdate } from "@/lib/ticket-history";
import { queueEmails } from "@/server/outbox";
import { POLL_ROLES } from "@/lib/poll";
import { pollToken, verifyPollToken } from "@/lib/poll-token";
import type { ActionState } from "@/lib/schemas";
import { baseUrl, dayOrTime, intIn, orNull, str } from "@/server/intake";

// Terminabstimmung zwischen Handwerker, Mieter und Eigentümer. Teilnehmer antworten ohne Anmeldung über einen signierten Link.

const participants = z.array(z.object({
  name: z.string().trim().min(1).max(120), role: z.enum(POLL_ROLES), email: z.union([z.literal(""), z.email()]).catch(""),
  personId: z.string().max(40).optional(), required: z.boolean(),
})).min(1).max(20);

async function mailAll(user: SessionUser, list: { id: string; name: string; email: string | null }[], subject: string, body: (p: { id: string; name: string }) => string): Promise<ActionState["notice"]> {
  const ids: string[] = [];
  for (const p of list) if (p.email) ids.push((await prisma.emailMessage.create({ data: { tenantId: user.tenantId, toAddress: p.email, subject, body: body(p) }, select: { id: true } })).id);
  return ids.length ? queueEmails(user.tenantId, ids, user) : undefined;
}
const invitation = (o: { title: string; location: string | null; note: string | null; sender: string }, link: string, name: string) =>
  [`Guten Tag ${name},`, `für „${o.title}“ suchen wir einen gemeinsamen Termin.${o.location ? ` Ort: ${o.location}.` : ""}`, ...(o.note ? [o.note] : []), `Bitte geben Sie hier an, welche Termine bei Ihnen passen (ohne Anmeldung):\n${link}`, `Freundliche Grüße\n${o.sender}`].join("\n\n");
const sender = async (tenantId: string) => (await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name ?? "";

export async function createPoll(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const title = str(fd, "title", 200);
  if (!title) return { error: "Bitte einen Betreff angeben" };
  const slots = [...new Set(fd.getAll("slot").map((s) => String(s).slice(0, 16)))].map(dayOrTime).filter((d) => d != null).sort((a, b) => +a - +b).slice(0, 12);
  if (!slots.length) return { error: "Bitte mindestens einen Termin vorschlagen" };
  let raw: unknown = null;
  try { raw = JSON.parse(str(fd, "participants", 20_000)); } catch { /* unten gemeldet */ }
  const people = participants.safeParse(raw);
  if (!people.success) return { error: "Bitte mindestens einen Teilnehmer mit Namen angeben" };
  const ticketId = str(fd, "ticketId");
  if (ticketId && !(await prisma.ticket.findFirst({ where: { id: ticketId, tenantId }, select: { id: true } }))) return { error: "Vorgang nicht gefunden" };
  const known = new Set((await prisma.person.findMany({ where: { tenantId, id: { in: people.data.flatMap((p) => p.personId ?? []) } }, select: { id: true } })).map((p) => p.id));
  const poll = await prisma.appointmentPoll.create({
    data: {
      tenantId, title, location: orNull(str(fd, "location")), note: orNull(str(fd, "note", 2000)), durationMin: intIn(fd, "durationMin", 5, 1440) ?? 60, ticketId: orNull(ticketId),
      slots: { create: slots.map((start) => ({ start })) },
      participants: { create: people.data.map((p) => ({ name: p.name, role: p.role, email: orNull(p.email), personId: p.personId && known.has(p.personId) ? p.personId : null, required: p.required })) },
    },
    include: { participants: true },
  });
  await audit(user, "CREATE", "AppointmentPoll", poll.id, title);
  const [base, loc, name] = [await baseUrl(), await getLocale(), await sender(tenantId)];
  const notice = fd.get("send") === "on" ? await mailAll(user, poll.participants, `Terminvorschläge: ${title}`, (p) => invitation({ ...poll, sender: name }, `${base}/${loc}/termin/${pollToken(p.id)}`, p.name)) : undefined;
  revalidatePath("/", "layout");
  return { ok: true, notice };
}

/** Alle erinnern, die noch nicht geantwortet haben. */
export async function remindPoll(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const poll = await prisma.appointmentPoll.findFirst({ where: { id: str(fd, "id"), tenantId: user.tenantId, status: "OFFEN" }, include: { participants: { where: { answeredAt: null, email: { not: null } } } } });
  if (!poll) return { error: "Abstimmung nicht gefunden" };
  if (!poll.participants.length) return { error: "Niemand mit E-Mail-Adresse ist offen" };
  const [base, loc, name] = [await baseUrl(), await getLocale(), await sender(user.tenantId)];
  const notice = await mailAll(user, poll.participants, `Erinnerung: ${poll.title}`, (p) => invitation({ ...poll, sender: name }, `${base}/${loc}/termin/${pollToken(p.id)}`, p.name));
  return { ok: true, notice };
}

export async function confirmPoll(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireWriter();
  const tenantId = user.tenantId;
  const poll = await prisma.appointmentPoll.findFirst({
    where: { id: str(fd, "id"), tenantId, status: "OFFEN" },
    include: { slots: true, participants: true, ticket: { select: { id: true, title: true, propertyId: true, reporterId: true, reporter: { select: { email: true } } } } },
  });
  const slot = poll?.slots.find((s) => s.id === str(fd, "slotId"));
  if (!poll || !slot) return { error: "Termin nicht gefunden" };
  const persons = poll.participants.flatMap((p) => (p.personId ? [{ id: p.personId }] : []));
  const claimed = await prisma.$transaction(async (tx) => {
    // zuerst beanspruchen: doppelter Klick legt keinen zweiten Termin an
    const { count } = await tx.appointmentPoll.updateMany({ where: { id: poll.id, status: "OFFEN" }, data: { status: "BESTAETIGT" } });
    if (!count) return false;
    const a = await tx.appointment.create({
      data: { tenantId, title: poll.title, type: "BESICHTIGUNG", start: slot.start, end: new Date(+slot.start + poll.durationMin * 60_000), location: poll.location, note: poll.note, propertyId: poll.ticket?.propertyId ?? null, persons: { connect: persons } },
    });
    await tx.appointmentPoll.update({ where: { id: poll.id }, data: { appointmentId: a.id } });
    if (poll.ticket) await tx.ticket.update({ where: { id: poll.ticket.id }, data: { visitAt: slot.start } });
    return true;
  });
  if (!claimed) return { error: "Der Termin steht schon fest" };
  if (poll.ticket) await recordTicketUpdate(tenantId, user.name, poll.ticket, { visitChanged: true, visitAt: slot.start });
  await audit(user, "UPDATE", "AppointmentPoll", poll.id, `Termin bestätigt: ${poll.title}`);
  const when = slotTime(slot.start, await getDateLocale("de"));
  const name = await sender(tenantId);
  const notice = await mailAll(user, poll.participants, `Termin steht fest: ${poll.title}`, (p) => [`Guten Tag ${p.name},`, `der Termin für „${poll.title}“ steht fest: ${when} Uhr.${poll.location ? ` Ort: ${poll.location}.` : ""}`, `Freundliche Grüße\n${name}`].join("\n\n"));
  revalidatePath("/", "layout");
  return { ok: true, notice };
}

export async function cancelPoll(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const r = await prisma.appointmentPoll.updateMany({ where: { id: str(fd, "id"), tenantId: user.tenantId, status: "OFFEN" }, data: { status: "ABGEBROCHEN" } });
  if (r.count) await audit(user, "UPDATE", "AppointmentPoll", str(fd, "id"), "Abstimmung beendet");
  revalidatePath("/", "layout");
}

/** Antwort eines Teilnehmers über den Link; ohne Anmeldung, der Token ist der Ausweis. */
export async function answerPoll(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = verifyPollToken(str(fd, "token", 200));
  const me = id ? await prisma.pollParticipant.findUnique({ where: { id }, include: { poll: { include: { slots: { select: { id: true } }, participants: { select: { id: true, answeredAt: true } } } } } }) : null;
  if (!me) return { error: "Der Link ist ungültig" };
  if (me.poll.status !== "OFFEN") return { error: "Die Abstimmung ist bereits beendet" };
  const yes = new Set(fd.getAll("slot").map(String));
  await prisma.$transaction([
    prisma.pollAnswer.deleteMany({ where: { participantId: me.id } }),
    prisma.pollAnswer.createMany({ data: me.poll.slots.map((s) => ({ slotId: s.id, participantId: me.id, yes: yes.has(s.id) })) }),
    prisma.pollParticipant.update({ where: { id: me.id }, data: { answeredAt: new Date(), comment: orNull(str(fd, "comment", 1000)) } }),
  ]);
  // Verwaltung erst benachrichtigen, wenn die letzte erste Antwort da ist
  if (!me.answeredAt && me.poll.participants.every((p) => p.id === me.id || p.answeredAt))
    await notifyManagers(me.poll.tenantId, { title: `Alle haben geantwortet: ${me.poll.title}`, link: `/polls#${me.poll.id}` });
  revalidatePath("/", "layout");
  return { ok: true };
}
