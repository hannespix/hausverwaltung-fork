import { ArrowLeft, Check, Reply, Send } from "lucide-react";
import { getTranslations, getLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireStaff, roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { Link } from "@/i18n/navigation";
import { dateTime } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { addr, loadThread, ownMailIdentity, threadWhere } from "@/lib/threads";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AttachmentImportProvider, MailAttachmentList } from "@/components/mail-attachments";
import { DeleteButton } from "@/components/delete-button";
import { MailBody } from "@/components/mail-body";
import { attachmentDefaults, attachmentImportOptions } from "@/server/attachments";
import { EmailCompose } from "@/components/email-compose";
import { sendEmail } from "@/server/actions/email";
import { setThreadDone, deleteThread } from "@/server/actions/inbound";
import { ActionButton } from "@/components/action-button";
import { ApplicantDialog } from "@/components/applicant-dialog";
import { ticketFromMail } from "@/server/actions/capture";
import { looksLikeInquiry, parseInquiry } from "@/lib/applicants";
import { cn } from "@/lib/utils";

/** Vorbelegung aus der Anfrage; fehlende Kontaktdaten aus dem Absender (Portale schreiben im Namen anderer, deshalb zuletzt). */
function applicantOf(body: string, fromName: string | null, from: string) {
  const r = parseInquiry(body);
  const parts = (fromName ?? "").split(/\s+/).filter(Boolean);
  return {
    firstName: r.firstName || (r.lastName ? "" : parts.slice(0, -1).join(" ")), lastName: r.lastName || parts.at(-1) || "", email: r.email || from, phone: r.phone || null,
    persons: r.persons, netIncome: r.netIncome, moveIn: r.moveIn || null, documentsOk: false, message: body.slice(0, 10_000),
  };
}

// Unterhaltung (#43): alle ein- und ausgehenden Mails eines Threads chronologisch.
export default async function ThreadPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const user = await requireStaff();
  const canWrite = roleAllows(user.role, WRITE_ROLES);
  const t = await getTranslations();
  const df = await getDateLocale(await getLocale());

  // Öffnen der Unterhaltung = gelesen (nur für Bearbeiter, Leser ändern nichts).
  if (canWrite) {
    await prisma.inboundEmail.updateMany({
      where: { ...threadWhere(user.tenantId, key), readAt: null },
      data: { readAt: new Date() },
    });
  }
  const [messages, own, documents, templates] = await Promise.all([
    loadThread(user.tenantId, key),
    ownMailIdentity(user.tenantId),
    prisma.document.findMany({
      where: { tenantId: user.tenantId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, name: true },
    }),
    prisma.template.findMany({
      where: { tenantId: user.tenantId },
      orderBy: [{ category: "asc" }, { name: "asc" }],
      select: { id: true, name: true, subject: true, body: true },
    }),
  ]);
  if (messages.length === 0) notFound();

  // Anhänge übernehmen (#52), vorbelegt je Absender (#51)
  const inboundMails = messages.flatMap((m) => (m.dir === "in" ? [m] : []));
  const hasPending = inboundMails.some((m) => m.attachments.some((a) => !a.documentId));
  const [importOptions, importDefaults] =
    canWrite && hasPending
      ? await Promise.all([attachmentImportOptions(user.tenantId), attachmentDefaults(user.tenantId, inboundMails.map((m) => m.personId))])
      : [null, new Map()];

  // Namen der Empfänger ausgehender Mails (Kontakte), für „An: Name <Adresse>“ (#44)
  const outAddrs = [...new Set(messages.flatMap((m) => (m.dir === "out" ? m.toAddress.split(/[,;]/).map((a) => a.trim()) : [])))];
  const contacts = await prisma.person.findMany({
    where: { tenantId: user.tenantId, email: { in: outAddrs, mode: "insensitive" } },
    select: { email: true, firstName: true, lastName: true },
  });
  const nameOf = new Map(contacts.map((c) => [c.email!.toLowerCase(), `${c.firstName} ${c.lastName}`.trim()]));
  const toLabel = (to: string) =>
    to.split(/[,;]/).map((a) => a.trim()).filter(Boolean).map((a) => addr(nameOf.get(a.toLowerCase()), a)).join(", ");

  // Eingegangene Mail → Vorgang oder Bewerbung
  const mailIds = inboundMails.map((m) => m.id);
  const [links, contractors] = await Promise.all([
    prisma.inboundEmail.findMany({ where: { tenantId: user.tenantId, id: { in: mailIds } }, select: { id: true, ticketId: true, applicant: { select: { unitId: true } } } }),
    prisma.contractor.findMany({ where: { tenantId: user.tenantId, email: { in: inboundMails.map((m) => m.fromAddress), mode: "insensitive" } }, select: { id: true, name: true, email: true } }),
  ]);
  const linkOf = new Map(links.map((l) => [l.id, l]));
  const contractorOf = (a: string) => contractors.find((c) => c.email?.toLowerCase() === a.toLowerCase());
  const inquiry = canWrite && inboundMails.some((m) => !linkOf.get(m.id)?.applicant && looksLikeInquiry(m.subject ?? "", m.body ?? ""));
  const now = new Date();
  const freeUnits = inquiry
    ? await prisma.unit.findMany({ where: { tenantId: user.tenantId, leases: { none: { startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gte: new Date(now.getTime() + 180 * 86_400_000) } }] } } }, select: { id: true, label: true, building: { select: { property: { select: { name: true, city: true } } } } }, take: 300 })
    : [];

  const first = messages[0];
  const last = messages[messages.length - 1];
  const subject = first.subject ?? "(ohne Betreff)";
  const inbound = messages.flatMap((m) => (m.dir === "in" ? [m] : []));
  const open = inbound.some((m) => !m.doneAt);
  // Antwort geht an die letzte eingegangene Mail, sonst Nachfassen an den letzten Empfänger.
  const lastIn = inbound.at(-1);
  const replyTarget = lastIn ?? last;
  const replyTo = lastIn ? lastIn.fromAddress : last.dir === "out" ? last.toAddress : "";
  const counterpart = lastIn
    ? lastIn.person ? `${lastIn.person.firstName} ${lastIn.person.lastName}`.trim() : lastIn.fromName || lastIn.fromAddress
    : first.dir === "out" ? first.toAddress : "";

  return (
    <AttachmentImportProvider options={importOptions}>
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <Button variant="ghost" size="sm" render={<Link href="/communication" />}>
            <ArrowLeft className="size-4" />
            {t("email.title")}
          </Button>
          <h1 className="truncate text-2xl font-semibold tracking-tight">{subject}</h1>
          <p className="text-sm text-muted-foreground">
            {counterpart} · {t("email.messageCount", { count: messages.length })}
          </p>
        </div>
        {canWrite && (
          <div className="flex shrink-0 items-center gap-2">
            <DeleteButton action={deleteThread} id={key} redirectTo="/communication" description={t("email.deleteThreadDesc")} />
            {inbound.length > 0 && (
              <form action={setThreadDone}>
                <input type="hidden" name="key" value={key} />
                <input type="hidden" name="value" value={open ? "true" : "false"} />
                <Button type="submit" variant="outline" size="sm">
                  <Check className="size-4" />
                  {t(open ? "email.markDone" : "email.markOpen")}
                </Button>
              </form>
            )}
            <EmailCompose
              persons={[]}
              documents={documents}
              templates={templates}
              defaultTo={replyTo}
              defaultSubject={/^re:/i.test(subject) ? subject : `Re: ${subject}`}
              quote={replyTarget.body ?? ""}
              triggerLabel={t("email.reply")}
              replyTo={{ kind: replyTarget.dir, id: replyTarget.id }}
              trigger={
                <Button size="sm">
                  <Reply className="size-4" />
                  {t("email.reply")}
                </Button>
              }
            />
          </div>
        )}
      </div>

      <div className="space-y-3">
        {messages.map((m) => {
          const from =
            m.dir === "in"
              ? addr(m.person ? `${m.person.firstName} ${m.person.lastName}`.trim() : m.fromName, m.fromAddress)
              : m.sentBy?.name
                ? `${m.sentBy.name} · ${own.from}`
                : own.from;
          const to = m.dir === "in" ? own.inbox : toLabel(m.toAddress);
          return (
            <Card key={m.dir + m.id} className={cn(m.dir === "out" && "ml-8 bg-muted/30", m.dir === "in" && "mr-8")}>
              <CardContent className="space-y-3">
                <div className="flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0 text-muted-foreground">
                    <div>
                      <span className="font-medium text-foreground">{t("email.from")}:</span> {from}
                    </div>
                    {to && (
                      <div>
                        <span className="font-medium text-foreground">{t("email.to")}:</span> {to}
                      </div>
                    )}
                    {m.dir === "out" && m.cc && <div>Cc: {m.cc}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted-foreground">{dateTime(m.at, df)}</span>
                    {m.dir === "in" ? (
                      <Badge variant="secondary">{t("persons.received")}</Badge>
                    ) : (
                      <Badge variant={m.status === "FEHLER" ? "destructive" : m.status === "GESENDET" ? "secondary" : "outline"}>
                        {t(`emailStatus.${m.status}`)}
                      </Badge>
                    )}
                    {canWrite && m.dir === "out" && m.status !== "GESENDET" && (
                      <form action={sendEmail}>
                        <input type="hidden" name="id" value={m.id} />
                        <Button type="submit" variant="ghost" size="icon" aria-label={t("email.send")} title={t("email.send")}>
                          <Send className="size-4" />
                        </Button>
                      </form>
                    )}
                  </div>
                </div>
                {m.subject && m.subject !== subject && <div className="text-sm font-medium">{m.subject}</div>}
                <MailBody html={m.dir === "out" ? m.html : null} text={m.body} />
                {m.dir === "in" && canWrite && (
                  <div className="flex flex-wrap items-center gap-2 border-t pt-2">
                    {contractorOf(m.fromAddress) && <Link href={`/contractors/${contractorOf(m.fromAddress)!.id}`} className="text-sm underline">{t("mailTo.contractor", { name: contractorOf(m.fromAddress)!.name })}</Link>}
                    {linkOf.get(m.id)?.ticketId ? (
                      <Button size="sm" variant="ghost" render={<Link href={`/tickets/${linkOf.get(m.id)!.ticketId}`} />}>{t("mailTo.openTicket")}</Button>
                    ) : (
                      <ActionButton action={ticketFromMail} fields={{ id: m.id }} size="sm" variant="outline">{t("mailTo.ticket")}</ActionButton>
                    )}
                    {linkOf.get(m.id)?.applicant ? (
                      <Button size="sm" variant="ghost" render={<Link href={`/leasing/${linkOf.get(m.id)!.applicant!.unitId}`} />}>{t("mailTo.openApplicant")}</Button>
                    ) : freeUnits.length > 0 && looksLikeInquiry(m.subject ?? "", m.body ?? "") && (
                      <ApplicantDialog
                        inboundEmailId={m.id} units={freeUnits.map((u) => ({ value: u.id, label: `${u.building.property.name} · ${u.label}` }))} trigger={<Button size="sm">{t("mailTo.applicant")}</Button>}
                        applicant={applicantOf(m.body ?? "", m.fromName, m.fromAddress)}
                      />
                    )}
                  </div>
                )}
                {m.attachments.length > 0 && (
                  <div className="border-t pt-2">
                    <MailAttachmentList
                      attachments={m.attachments}
                      inbound={m.dir === "in"}
                      defaults={m.dir === "in" && m.personId ? importDefaults.get(m.personId) : undefined}
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
    </AttachmentImportProvider>
  );
}
