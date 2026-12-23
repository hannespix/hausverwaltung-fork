import { getTranslations, getLocale } from "next-intl/server";
import { requireStaff } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { date } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { DataTable, DataBody, DataRow, SortHead } from "@/components/data-table";
import { LazyDialog } from "@/components/lazy-dialog";
import { tablePage, type SearchParams } from "@/lib/table-page";
import { unitSortKey } from "@/lib/data-table";
import { loadTicketDialog, loadTicketHistoryDialog } from "@/server/actions/dialogs";
import { Clock, MessageSquare, Plus } from "lucide-react";
import { ContractorDialog, MaintenanceDialog } from "@/components/ticket-dialogs";
import { DeleteButton } from "@/components/delete-button";
import { LinkedDocs } from "@/components/document-dialog";
import {
  deleteTicket,
  deleteContractor,
  deleteMaintenance,
  advanceMaintenance,
  addTicketTime,
} from "@/server/actions/maintenance";
import { PhoneLink } from "@/components/phone-link";
import { Link } from "@/i18n/navigation";

export default async function TicketsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  const t = await getTranslations();
  const locale = await getLocale();
  const df = await getDateLocale(locale);
  const tenantId = user.tenantId;

  const [tickets, contractors, maintenance, properties, sp] = await Promise.all([
    // schlank: nur was Liste, Suche und Sortierung brauchen; Verlauf und Dokumente (Anzahl) folgen für die sichtbare Seite
    prisma.ticket.findMany({
      where: { tenantId },
      select: {
        id: true, title: true, description: true, category: true, priority: true, status: true, dueDate: true, timeSpentMin: true,
        propertyId: true, unitId: true,
        property: { select: { name: true } },
        unit: { select: { label: true, building: { select: { property: { select: { id: true, name: true } } } } } },
        assignee: { select: { name: true } },
      },
      orderBy: [{ status: "asc" }, { dueDate: "asc" }, { createdAt: "desc" }],
    }),
    prisma.contractor.findMany({ where: { tenantId }, orderBy: { name: "asc" } }),
    prisma.maintenanceContract.findMany({
      where: { tenantId },
      include: { property: true, contractor: true, _count: { select: { documents: true } } },
      orderBy: { nextDue: "asc" },
    }),
    prisma.property.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
    searchParams,
  ]);

  const propertyOpts = properties.map((p) => ({ value: p.id, label: p.name }));
  const contractorOpts = contractors.map((c) => ({ value: c.id, label: `${c.name} (${c.trade})` }));

  const now = new Date();
  const prioVariant = (p: string) => (p === "HOCH" ? "destructive" : p === "MITTEL" ? "secondary" : "outline");
  const statusVariant = (s: string) =>
    s === "ERLEDIGT" ? "secondary" : s === "IN_ARBEIT" ? "default" : s === "WARTEND" ? "outline" : "outline";
  const fmtTime = (min: number) => `${Math.floor(min / 60)}h ${min % 60}m`;

  // Objekt und Einheit: mit Einheit gilt deren Objekt
  const placeOf = (tk: (typeof tickets)[number]) => ({
    propertyId: tk.unit?.building.property.id ?? tk.propertyId,
    property: tk.unit?.building.property.name ?? tk.property?.name ?? null,
    unit: tk.unit?.label ?? null,
  });
  const paged = tablePage(
    tickets.map((tk) => {
      // Standard: offen → in Arbeit → wartend → erledigt, darin Priorität hoch zuerst, dann Fälligkeit
      const stRank = ["OFFEN", "IN_ARBEIT", "WARTEND", "ERLEDIGT"].indexOf(tk.status);
      const prRank = ["NIEDRIG", "MITTEL", "HOCH"].indexOf(tk.priority);
      const dueKey = tk.dueDate ? tk.dueDate.toISOString().slice(0, 10) : "9999";
      const place = placeOf(tk);
      return {
        sort: { title: tk.title, place: place.property ? unitSortKey(place.property, place.unit ?? "") : null, cat: t(`ticketCategory.${tk.category}`), prio: prRank, status: `${stRank}|${2 - prRank}|${dueKey}`, due: tk.dueDate?.getTime() ?? null, assignee: tk.assignee?.name ?? null, time: tk.timeSpentMin },
        search: `${tk.title} ${place.property ?? ""} ${place.unit ?? ""} ${tk.description ?? ""} ${t(`ticketCategory.${tk.category}`)} ${t(`ticketStatus.${tk.status}`)} ${tk.assignee?.name ?? ""}`,
        filter: { status: tk.status, prio: tk.priority, cat: tk.category, property: place.propertyId },
      };
    }),
    sp,
    { defaultSort: "status:asc" },
  );
  const rows = paged.idx.map((i) => tickets[i]);
  const details = new Map(
    (await prisma.ticket.findMany({
      where: { tenantId, id: { in: rows.map((r) => r.id) } },
      select: {
        id: true,
        // updates: Verlauf (#119) aus Oberfläche, Portal, REST-API und MCP
        _count: { select: { documents: true, updates: true } },
      },
    })).map((d) => [d.id, d]),
  );

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("tickets.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("tickets.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" render={<a href="/api/export/tickets" />}>
            {t("common.exportCsv")}
          </Button>
          <LazyDialog load={loadTicketDialog} trigger={{ label: t("tickets.new"), icon: <Plus className="size-4" />, text: true }} />
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          {tickets.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">{t("tickets.empty")}</p>
          ) : (
            <DataTable csvName={t("tickets.title")} defaultSort="status:asc" paged={{ visible: paged.visible, total: paged.total, page: paged.page, pages: paged.pages }} filters={[{ col: "status", label: t("tickets.status"), options: ["OFFEN", "IN_ARBEIT", "WARTEND", "ERLEDIGT"].map((k) => ({ value: k, label: t(`ticketStatus.${k}`) })) }, { col: "prio", label: t("tickets.priority"), options: ["HOCH", "MITTEL", "NIEDRIG"].map((k) => ({ value: k, label: t(`ticketPriority.${k}`) })) }, { col: "property", label: t("tickets.property"), options: propertyOpts }, { col: "cat", label: t("tickets.category"), options: [...new Set(tickets.map((x) => x.category))].map((k) => ({ value: k, label: t(`ticketCategory.${k}`) })) }]}>
<Table>
              <TableHeader>
                <TableRow>
                  <SortHead col="title">{t("fields.name")}</SortHead>
                  <SortHead col="place">{t("ticketList.place")}</SortHead>
                  <SortHead col="cat">{t("tickets.category")}</SortHead>
                  <SortHead col="prio" firstDir="desc">{t("tickets.priority")}</SortHead>
                  <SortHead col="status">{t("tickets.status")}</SortHead>
                  <SortHead col="due">{t("tickets.dueDate")}</SortHead>
                  <SortHead col="assignee">{t("tickets.assignee")}</SortHead>
                  <SortHead col="time" firstDir="desc" className="text-right">{t("tickets.time")}</SortHead>
                  <SortHead csv={false} className="w-32 text-right">{t("common.actions")}</SortHead>
                </TableRow>
              </TableHeader>
              <DataBody colSpan={9}>
                {rows.map((tk) => {
                  const place = placeOf(tk);
                  const detail = details.get(tk.id);
                  const overdue = tk.dueDate && tk.dueDate < now && tk.status !== "ERLEDIGT";
                  return (
                    <DataRow key={tk.id} sort={{}}>
                      <TableCell className="min-w-48 font-medium whitespace-normal">
                        <Link href={`/tickets/${tk.id}`} className="hover:underline">
                          {tk.title}
                        </Link>
                      </TableCell>
                      <TableCell className="min-w-40 whitespace-normal">
                        {place.property ? (
                          <>
                            <Link href={`/properties/${place.propertyId}`} className="hover:underline">{place.property}</Link>
                            {tk.unitId && <> · <Link href={`/units/${tk.unitId}`} className="hover:underline">{place.unit}</Link></>}
                          </>
                        ) : (
                          <span className="text-muted-foreground">{t("ticketList.noPlace")}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{t(`ticketCategory.${tk.category}`)}</TableCell>
                      <TableCell>
                        <Badge variant={prioVariant(tk.priority)}>{t(`ticketPriority.${tk.priority}`)}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusVariant(tk.status)}>{t(`ticketStatus.${tk.status}`)}</Badge>
                      </TableCell>
                      <TableCell className={overdue ? "font-medium text-destructive" : "text-muted-foreground"}>
                        {tk.dueDate ? date(tk.dueDate, df) : t("common.none")}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {tk.assignee?.name ?? t("tickets.unassigned")}
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">{fmtTime(tk.timeSpentMin)}</TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          {/* Fotos, Kostenvoranschläge, Rechnungen am Ticket (#99) */}
                          <LinkedDocs
                            link={`ticket:${tk.id}`}
                            count={detail?._count.documents ?? 0}
                            preset={{ propertyId: tk.propertyId, unitId: tk.unitId }}
                          />
                          <LazyDialog load={loadTicketHistoryDialog} id={tk.id} trigger={{ label: t("tickets.history"), icon: <MessageSquare className="size-4" />, count: detail?._count.updates }} />
                          {/* Zeit erfassen: +15 min Schnellbuchung */}
                          <form action={addTicketTime}>
                            <input type="hidden" name="id" value={tk.id} />
                            <input type="hidden" name="minutes" value="15" />
                            <Button type="submit" variant="ghost" size="icon" aria-label={t("tickets.addTime")}>
                              <Clock className="size-4" />
                            </Button>
                          </form>
                          <LazyDialog load={loadTicketDialog} id={tk.id} />
                          <DeleteButton action={deleteTicket} id={tk.id} />
                        </div>
                      </TableCell>
                    </DataRow>
                  );
                })}
              </DataBody>
            </Table>
</DataTable>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Handwerker */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">{t("tickets.contractors")}</CardTitle>
            <ContractorDialog />
          </CardHeader>
          <CardContent className="space-y-2">
            {contractors.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("tickets.noContractors")}</p>
            ) : (
              contractors.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-md border px-3 py-2">
                  <div className="text-sm">
                    <Link href={`/contractors/${c.id}`} className="font-medium hover:underline" data-testid={`contractor-${c.id}`}>
                      {c.name}
                    </Link>
                    <span className="text-muted-foreground"> · {c.trade}</span>
                    {c.phone || c.email ? (
                      <div className="text-xs text-muted-foreground">
                        {c.phone && <PhoneLink phone={c.phone} />}
                        {c.phone && c.email ? " · " : ""}
                        {c.email}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center">
                    <ContractorDialog contractor={c} />
                    <DeleteButton action={deleteContractor} id={c.id} />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Wartung */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">{t("tickets.maintenance")}</CardTitle>
            <MaintenanceDialog properties={propertyOpts} contractors={contractorOpts} />
          </CardHeader>
          <CardContent className="space-y-2">
            {maintenance.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("tickets.noMaintenance")}</p>
            ) : (
              maintenance.map((m) => (
                <div key={m.id} className="flex items-center justify-between rounded-md border px-3 py-2">
                  <div className="text-sm">
                    <span className="font-medium">{m.title}</span>
                    <div className="text-xs text-muted-foreground">
                      {m.property.name} · {t("tickets.nextDue")}: {date(m.nextDue, df)}
                      {m.nextDue < now && (
                        <Badge variant="destructive" className="ml-2">
                          {t("tickets.overdue")}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <form action={advanceMaintenance}>
                      <input type="hidden" name="id" value={m.id} />
                      <Button type="submit" variant="ghost" size="sm">
                        {t("tickets.markNext")}
                      </Button>
                    </form>
                    <LinkedDocs link={`maintenance:${m.id}`} count={m._count.documents} preset={{ propertyId: m.propertyId, category: "PROTOKOLL" }} />
                    <MaintenanceDialog properties={propertyOpts} contractors={contractorOpts} contract={m} />
                    <DeleteButton action={deleteMaintenance} id={m.id} />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
