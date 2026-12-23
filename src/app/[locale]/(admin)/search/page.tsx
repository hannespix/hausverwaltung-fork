import { getTranslations } from "next-intl/server";
import { Building2, DoorOpen, Users, FileSignature, FileText, Wrench } from "lucide-react";
import { requireStaff } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { Link } from "@/i18n/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { contentSnippet } from "@/lib/search-snippet";
import { everyTerm, ibanPart, phoneCore, searchTerms, termsRegExp } from "@/lib/search-query";
import { personIdsByPhone } from "@/server/phone-search";
import { SearchForm } from "@/components/search-box";

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const sp = await searchParams;
  const user = await requireStaff();
  const t = await getTranslations();
  const tenantId = user.tenantId;
  const q = (sp.q ?? "").trim();

  // Jedes Wort zählt für sich („Vorname Nachname“, „Müller Hauptstr“); Telefon und IBAN in jeder Schreibweise
  const terms = searchTerms(q);
  const phone = phoneCore(q);
  const iban = ibanPart(q);
  const byPhone = phone ? await personIdsByPhone(tenantId, phone) : [];
  type Like = { contains: string; mode: "insensitive" };
  const personName = (like: Like) => [{ firstName: like }, { lastName: like }];
  const propertyLike = (like: Like) => ({ OR: [{ name: like }, { street: like }] });
  const unitLike = (like: Like) => ({ OR: [{ label: like }, { building: { OR: [{ name: like }, { property: propertyLike(like) }] } }] });
  // Kontakte, die über Telefon oder IBAN gefunden wurden
  const direct = [
    ...(byPhone.length ? [{ id: { in: byPhone } }] : []),
    ...(iban ? [{ iban: { contains: iban } }, { mandates: { some: { iban: { contains: iban } } } }] : []),
  ];

  const [properties, units, persons, leases, tickets, documents] = terms.length
    ? await Promise.all([
        prisma.property.findMany({
          where: { tenantId, ...everyTerm(terms, (like) => [{ name: like }, { street: like }, { city: like }, { zip: like }]) },
          orderBy: { name: "asc" },
          take: 20,
        }),
        prisma.unit.findMany({
          where: {
            tenantId,
            // mindestens ein Wort muss die Einheit selbst treffen, sonst stünde bei jedem Objekt das ganze Haus
            OR: terms.map((x) => ({ label: { contains: x, mode: "insensitive" as const } })),
            ...everyTerm(terms, (like) => [unitLike(like)]),
          },
          include: { building: { include: { property: { select: { name: true } } } } },
          take: 20,
        }),
        prisma.person.findMany({
          where: { tenantId, OR: [everyTerm(terms, (like) => [...personName(like), { email: like }, { accountHolder: like }]), ...direct] },
          orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
          take: 20,
        }),
        prisma.lease.findMany({
          where: {
            tenantId,
            OR: [
              everyTerm(terms, (like) => [{ unit: { label: like } }, { unit: { building: { property: propertyLike(like) } } }, { paymentReference: like }, { renters: { some: { person: { OR: personName(like) } } } }]),
              ...(direct.length ? [{ renters: { some: { person: { OR: direct } } } }] : []),
            ],
          },
          include: {
            unit: { select: { label: true, building: { select: { property: { select: { name: true } } } } } },
            renters: { select: { person: { select: { firstName: true, lastName: true } } } },
          },
          orderBy: { startDate: "desc" },
          take: 20,
        }),
        prisma.ticket.findMany({
          where: {
            tenantId,
            ...everyTerm(terms, (like) => [
              { title: like },
              { description: like },
              { property: propertyLike(like) },
              { unit: unitLike(like) },
              { reporter: { name: like } },
              { contractor: { name: like } },
              // Mieter der Wohnung, solange der Vertrag läuft
              { unit: { leases: { some: { OR: [{ endDate: null }, { endDate: { gte: new Date() } }], renters: { some: { person: { OR: personName(like) } } } } } } },
            ]),
          },
          select: {
            id: true, title: true, status: true, property: { select: { name: true } },
            unit: { select: { label: true, building: { select: { property: { select: { name: true } } } } } },
          },
          orderBy: [{ status: "asc" }, { createdAt: "desc" }],
          take: 20,
        }),
        prisma.document.findMany({
          where: {
            tenantId,
            ...everyTerm(terms, (like) => [
              { name: like },
              { property: { name: like } },
              { unit: { label: like } },
              { person: { OR: personName(like) } },
              { content: like }, // Textinhalt (#157)
            ]),
          },
          include: {
            property: { select: { name: true } },
            unit: { select: { label: true } },
            person: { select: { firstName: true, lastName: true } },
          },
          omit: { content: false },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
      ])
    : [[], [], [], [], [], []];
  const mark = termsRegExp(terms);

  const total = properties.length + units.length + persons.length + leases.length + tickets.length + documents.length;

  const groups = [
    {
      key: "properties",
      icon: Building2,
      items: properties.map((p) => ({ id: p.id, label: p.name, sub: `${p.zip} ${p.city}`, href: `/properties/${p.id}` })),
    },
    {
      key: "units",
      icon: DoorOpen,
      items: units.map((u) => ({ id: u.id, label: u.label, sub: u.building.property.name, href: `/units/${u.id}` })),
    },
    {
      key: "persons",
      icon: Users,
      items: persons.map((p) => ({ id: p.id, label: `${p.firstName} ${p.lastName}`.trim(), sub: [p.phone, p.email].filter(Boolean).join(" · "), href: `/persons/${p.id}` })),
    },
    {
      key: "leases",
      icon: FileSignature,
      items: leases.map((l) => ({ id: l.id, label: `${l.unit.building.property.name} · ${l.unit.label}`, sub: l.renters.map((r) => `${r.person.firstName} ${r.person.lastName}`.trim()).join(", "), href: `/leases/${l.id}` })),
    },
    {
      key: "tickets",
      icon: Wrench,
      items: tickets.map((x) => ({
        id: x.id,
        label: x.title,
        sub: [t(`ticketStatus.${x.status}`), x.unit?.building.property.name ?? x.property?.name, x.unit?.label].filter(Boolean).join(" · "),
        href: `/tickets/${x.id}`,
      })),
    },
    {
      key: "documents",
      icon: FileText,
      items: documents.map((d) => ({
        id: d.id,
        label: d.name,
        sub: [d.property?.name, d.unit?.label, d.person ? `${d.person.firstName} ${d.person.lastName}`.trim() : null]
          .filter(Boolean)
          .join(" · "),
        snippet: contentSnippet(d.content, q) ?? terms.map((x) => contentSnippet(d.content, x)).find(Boolean) ?? null,
        href: `/api/documents/${d.id}?inline=1`,
        raw: true, // externer API-Pfad → normaler <a> ohne Locale-Präfix
      })),
    },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("search.title")}</h1>
        <p className="text-sm text-muted-foreground">
          {q ? t("search.resultsFor", { q, count: total }) : t("search.prompt")}
        </p>
        <SearchForm key={q} defaultValue={q} />
      </div>

      {q && total === 0 && <p className="text-sm text-muted-foreground">{t("search.noResults")}</p>}

      <div className="grid gap-6 md:grid-cols-2">
        {groups.map((g) => (
          <Card key={g.key}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <g.icon className="size-4" />
                {t(`nav.${g.key}`)} ({g.items.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              {g.items.map((it) => {
                const cls = "flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted max-sm:min-h-10";
                const snippet = "snippet" in it ? (it.snippet as string | null) : null;
                const inner = (
                  <>
                    <span className="min-w-0">
                      <span className="font-medium">{it.label}</span>
                      {snippet && (
                        <span className="line-clamp-2 block text-xs text-muted-foreground">
                          {/* Treffer hervorheben (#157) */}
                          {(mark ? snippet.split(new RegExp(mark, "gi")) : [snippet]).map((part, i) =>
                            i % 2 ? <mark key={i} className="rounded bg-amber-200 px-0.5 text-foreground dark:bg-amber-500/40">{part}</mark> : part,
                          )}
                        </span>
                      )}
                    </span>
                    {it.sub && <span className="max-w-1/2 shrink-0 text-right text-xs text-muted-foreground">{it.sub}</span>}
                  </>
                );
                return "raw" in it && it.raw ? (
                  <a key={it.id} href={it.href} target="_blank" rel="noopener" className={cls}>
                    {inner}
                  </a>
                ) : (
                  <Link key={it.id} href={it.href} className={cls}>
                    {inner}
                  </Link>
                );
              })}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
