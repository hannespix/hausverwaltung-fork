import { Mail, Sparkles } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireUser, roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { date, dateTime, money, wallTime } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { getTenantCurrency } from "@/lib/tenant-currency";
import { compareOffers, damageKind, DAMAGE_STEPS, matchContractors } from "@/lib/damage";
import { suggestSlots } from "@/lib/poll";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DeleteButton } from "@/components/delete-button";
import { LinkedDocs } from "@/components/document-dialog";
import { OfferDialog } from "@/components/offer-dialog";
import { PageHead } from "@/components/page-head";
import { PhoneLink } from "@/components/phone-link";
import { PollCard, pollInclude } from "@/components/poll-card";
import { PollDialog, type PollPerson } from "@/components/poll-form";
import { TicketDialog, TicketHistoryDialog } from "@/components/ticket-dialogs";
import { deleteTicket } from "@/server/actions/maintenance";
import { acceptOffer, assignContractor, deleteOffer } from "@/server/actions/offers";

const person = { select: { id: true, firstName: true, lastName: true, email: true, phone: true } } as const;
const nameOf = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

// Vorgang im Ganzen: nächste Schritte, Handwerker, Angebotsvergleich, Termin, Verlauf
export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const canWrite = roleAllows(user.role, WRITE_ROLES);
  const tenantId = user.tenantId;
  const t = await getTranslations();
  const locale = await getLocale();
  const df = await getDateLocale(locale);
  const now = new Date();
  const tk = await prisma.ticket.findFirst({
    where: { id, tenantId },
    include: {
      property: { include: { landlord: person } }, contractor: true, assignee: { select: { name: true } }, reporter: { select: { name: true } },
      unit: { include: { owners: { select: { person } }, leases: { where: { startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gte: now } }] }, select: { id: true, renters: { select: { person } } } } } },
      updates: { orderBy: { createdAt: "desc" } }, offers: { include: { document: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } },
      documents: { select: { id: true, name: true }, orderBy: { createdAt: "desc" } }, inboundEmails: { select: { id: true, threadId: true, subject: true, fromAddress: true } },
      polls: { include: pollInclude, orderBy: { createdAt: "desc" } },
    },
  });
  if (!tk) notFound();
  const [contractors, properties, units, users, currency] = await Promise.all([
    prisma.contractor.findMany({ where: { tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true, trade: true, phone: true } }),
    prisma.property.findMany({ where: { tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.unit.findMany({ where: { tenantId }, select: { id: true, label: true, building: { select: { property: { select: { name: true } } } } }, orderBy: { createdAt: "asc" } }),
    prisma.user.findMany({ where: { tenantId, role: { in: ["ADMIN", "VERWALTER", "BUCHHALTUNG"] } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getTenantCurrency(tenantId),
  ]);
  const contractorOpts = contractors.map((c) => ({ value: c.id, label: `${c.name} (${c.trade})` }));
  const kind = damageKind(`${tk.title} ${tk.description ?? ""}`);
  const damage = tk.category === "SCHADEN" || tk.category === "STOERUNG" || kind !== "SONST";
  const suggested = tk.contractorId || !damage ? [] : matchContractors(kind, contractors).slice(0, 3);
  const renters = tk.unit?.leases.flatMap((l) => l.renters.map((r) => r.person)) ?? [];
  const owners = tk.unit?.owners.length ? tk.unit.owners.map((o) => o.person) : tk.property?.landlord ? [tk.property.landlord] : [];
  const offers = tk.offers.map((o) => ({ ...o, amount: Number(o.amount) }));
  const ranked = compareOffers(offers);
  const m = (n: number) => money(n, locale, currency);
  const done = tk.status === "ERLEDIGT";
  const people: PollPerson[] = [
    ...(tk.contractor ? [{ name: tk.contractor.name, role: "HANDWERKER" as const, email: tk.contractor.email ?? "", required: true }] : []),
    ...renters.slice(0, 1).map((p) => ({ name: nameOf(p), role: "MIETER" as const, email: p.email ?? "", personId: p.id, required: true })),
    ...owners.slice(0, 1).map((p) => ({ name: nameOf(p), role: "EIGENTUEMER" as const, email: p.email ?? "", personId: p.id, required: false })),
  ];
  const place = tk.property ? `${tk.property.street}, ${tk.property.zip} ${tk.property.city}${tk.unit ? ` (${tk.unit.label})` : ""}` : "";
  const contacts = [...renters.map((p) => ({ p, role: "MIETER" })), ...owners.map((p) => ({ p, role: "EIGENTUEMER" }))];
  const fact = (label: string, value: React.ReactNode) => value ? <div className="flex justify-between gap-4 text-sm"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 text-right break-words">{value}</dd></div> : null;

  return (
    <div className="space-y-6">
      <PageHead
        title={tk.title} back={{ href: "/tickets", label: t("tickets.title") }}
        subtitle={
          <span className="flex flex-wrap gap-2 pt-1">
            <Badge variant={done ? "secondary" : "default"}>{t(`ticketStatus.${tk.status}`)}</Badge>
            <Badge variant={tk.priority === "HOCH" ? "destructive" : "outline"}>{t("ticket.priority", { value: t(`ticketPriority.${tk.priority}`) })}</Badge>
            <Badge variant="outline">{t(`ticketCategory.${tk.category}`)}</Badge>
          </span>
        }
      >
        {canWrite && (
          <>
            <TicketDialog
              properties={properties.map((p) => ({ value: p.id, label: p.name }))} units={units.map((u) => ({ value: u.id, label: `${u.building.property.name} · ${u.label}` }))}
              contractors={contractorOpts} users={users.map((u) => ({ value: u.id, label: u.name }))} ticket={{ ...tk, hasReporter: !!tk.reporterId }}
            />
            <DeleteButton action={deleteTicket} id={tk.id} redirectTo="/tickets" />
          </>
        )}
      </PageHead>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0 space-y-6">
          {tk.description && <Card><CardContent className="text-sm whitespace-pre-wrap break-words">{tk.description}</CardContent></Card>}

          {damage && !done && (
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Sparkles className="size-4" />{t("ticket.solution", { kind: t(`damageKind.${kind}`) })}</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                  {Array.from({ length: DAMAGE_STEPS[kind] }, (_, i) => <li key={i}>{t(`damageStep.${kind}.${i + 1}`)}</li>)}
                </ol>
                {suggested.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-sm font-medium">{t("ticket.suggested")}</p>
                    {suggested.map((c) => (
                      <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                        <span><Link href={`/contractors/${c.id}`} className="font-medium hover:underline">{c.name}</Link> · {c.trade}{c.phone && <> · <PhoneLink phone={c.phone} /></>}</span>
                        {canWrite && <form action={assignContractor}><input type="hidden" name="ticketId" value={tk.id} /><input type="hidden" name="contractorId" value={c.id} /><Button type="submit" size="sm" variant="outline">{t("ticket.assign")}</Button></form>}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <CardTitle className="text-base">{t("offer.title")}</CardTitle>
              {canWrite && <OfferDialog ticketId={tk.id} contractors={contractorOpts} />}
            </CardHeader>
            <CardContent className="space-y-3">
              {ranked.length === 0 && <p className="text-sm text-muted-foreground">{t("offer.empty")}</p>}
              {ranked.map((r, i) => (
                <div key={r.offer.id} className={`rounded-lg border p-3 ${r.offer.accepted ? "border-primary" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className="font-medium">{r.offer.company}</span>
                      {r.offer.accepted ? <Badge className="ml-2">{t("offer.accepted")}</Badge> : i === 0 && ranked.length > 1 && !ranked.some((x) => x.offer.accepted) && <Badge variant="secondary" className="ml-2">{t("offer.recommended")}</Badge>}
                      <div className="text-lg font-semibold tabular-nums">{m(r.offer.amount)}</div>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-1">
                        {!r.offer.accepted && <form action={acceptOffer}><input type="hidden" name="id" value={r.offer.id} /><Button type="submit" size="sm" variant="outline">{t("offer.accept")}</Button></form>}
                        <OfferDialog ticketId={tk.id} contractors={contractorOpts} offer={r.offer} />
                        <DeleteButton action={deleteOffer} id={r.offer.id} />
                      </div>
                    )}
                  </div>
                  <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {r.offer.startDate && <li>{t("offer.startAt", { date: date(r.offer.startDate, df) })}</li>}
                    {r.reasons.map((x) => <li key={x.code} className={x.code === "missing" || x.code === "noItems" ? "text-amber-700 dark:text-amber-400" : ""}>{t(`offer.reason.${x.code}`, { amount: "amount" in x ? m(x.amount) : "", pct: "pct" in x ? x.pct : 0, years: "years" in x ? x.years : 0, items: "items" in x ? x.items : "" })}</li>)}
                  </ul>
                  {r.offer.items && <p className="mt-2 text-sm whitespace-pre-wrap">{r.offer.items}</p>}
                  {r.offer.note && <p className="mt-1 text-sm text-muted-foreground">{r.offer.note}</p>}
                  {r.offer.document && <a className="mt-1 inline-block text-sm underline" href={`/api/documents/${r.offer.document.id}`} target="_blank" rel="noreferrer">{r.offer.document.name}</a>}
                </div>
              ))}
              {ranked.length > 1 && <p className="text-xs text-muted-foreground">{t("offer.how")}</p>}
            </CardContent>
          </Card>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{t("poll.title")}</h2>
              {canWrite && !done && <PollDialog ticketId={tk.id} title={tk.title} location={place} slots={suggestSlots(now)} people={people} />}
            </div>
            {tk.polls.length === 0 && <p className="text-sm text-muted-foreground">{t("ticket.noPoll")}</p>}
            {tk.polls.map((p) => <PollCard key={p.id} poll={p} canWrite={canWrite} />)}
          </section>
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardContent>
              <dl className="space-y-2">
                {fact(t("ticket.property"), tk.property && <Link href={`/properties/${tk.property.id}`} className="hover:underline">{tk.property.name}</Link>)}
                {fact(t("ticket.unit"), tk.unit && <Link href={`/units/${tk.unit.id}`} className="hover:underline">{tk.unit.label}</Link>)}
                {fact(t("tickets.contractor"), tk.contractor && <><Link href={`/contractors/${tk.contractor.id}`} className="hover:underline">{tk.contractor.name}</Link>{tk.contractor.phone && <div><PhoneLink phone={tk.contractor.phone} /></div>}</>)}
                {fact(t("tickets.visitAt"), tk.visitAt && wallTime(tk.visitAt, df))}
                {fact(t("tickets.dueDate"), tk.dueDate && <span className={!done && tk.dueDate < now ? "font-medium text-destructive" : ""}>{date(tk.dueDate, df)}</span>)}
                {fact(t("tickets.assignee"), tk.assignee?.name)}
                {fact(t("ticket.reporter"), tk.reporter?.name)}
                {fact(t("ticket.created"), date(tk.createdAt, df))}
              </dl>
            </CardContent>
          </Card>
          {contacts.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-base">{t("ticket.contacts")}</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {contacts.map(({ p, role }) => (
                  <div key={role + p.id}>
                    <Link href={`/persons/${p.id}`} className="font-medium hover:underline">{nameOf(p)}</Link> <span className="text-muted-foreground">· {t(`poll.roles.${role}`)}</span>
                    <div className="text-muted-foreground">{p.phone && <PhoneLink phone={p.phone} />}{p.phone && p.email ? " · " : ""}{p.email}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">{t("documents.title")}</CardTitle>
              {canWrite && <LinkedDocs link={`ticket:${tk.id}`} count={0} preset={{ propertyId: tk.propertyId, unitId: tk.unitId }} />}
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              {tk.documents.length === 0 && <p className="text-muted-foreground">{t("documents.empty")}</p>}
              {tk.documents.map((d) => <a key={d.id} href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer" className="block truncate hover:underline">{d.name}</a>)}
              {tk.inboundEmails.map((e) => <Link key={e.id} href={`/communication/thread/${encodeURIComponent(e.threadId ?? e.id)}`} className="flex items-center gap-2 truncate hover:underline"><Mail className="size-4 shrink-0" />{e.subject || e.fromAddress}</Link>)}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">{t("ticket.history")}</CardTitle>
              {canWrite && <TicketHistoryDialog ticketId={tk.id} title={tk.title} hasReporter={!!tk.reporterId} updates={tk.updates} />}
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {tk.updates.length === 0 && <p className="text-muted-foreground">{t("ticket.noHistory")}</p>}
              {tk.updates.map((u) => (
                <div key={u.id} className="border-l-2 pl-3">
                  <div className="text-xs text-muted-foreground">{dateTime(u.createdAt, df)}{u.author ? ` · ${u.author}` : ""}</div>
                  {u.status && <div>{t(`ticketStatus.${u.status}`)}</div>}
                  {u.visitAt && <div>{t("tickets.visitAt")}: {wallTime(u.visitAt, df)}</div>}
                  {u.message && <div className="whitespace-pre-wrap break-words">{u.message}</div>}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
