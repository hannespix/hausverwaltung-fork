import { getTranslations } from "next-intl/server";
import { supportsEuroExports } from "@/lib/currency";
import { auth } from "@/auth";
import { actingTenantId } from "@/lib/acting-tenant";
import { roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { toPain008 } from "@/lib/adapters/sepa";
import { creditorProblems, parseCollectionDate } from "@/lib/sepa-debit";
import { loadCreditor, loadDebitPlan } from "@/server/sepa";

// Lastschriftdatei zum Einzugstag (?date=YYYY-MM-DD). Fehlen Angaben, kommt eine Meldung statt einer Datei,
// die die Bank ablehnt.
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });
  if (!roleAllows(session.user.role, WRITE_ROLES)) return new Response("Forbidden", { status: 403 });

  const tenantId = await actingTenantId(session.user);
  const creditor = await loadCreditor(tenantId);
  if (!creditor || !supportsEuroExports(creditor.currency)) {
    return new Response("SEPA export is available only for EUR", { status: 403 });
  }

  const query = new URL(req.url).searchParams;
  const locale = query.get("locale");
  const t = await getTranslations({ locale: locale === "en" || locale === "pt-BR" ? locale : "de", namespace: "sepa" });
  const refuse = (lines: string[]) => new Response(lines.join("\n"), { status: 409, headers: { "Content-Type": "text/plain; charset=utf-8" } });

  const missing = creditorProblems(creditor);
  if (missing.length) return refuse([t("incomplete"), ...missing.map((m) => `- ${t(`problem.${m}`)}`)]);
  const now = new Date();
  const date = parseCollectionDate(query.get("date"), now);
  if (!date) return refuse([t("badDate")]);
  const { entries } = await loadDebitPlan(tenantId, date, now);
  if (!entries.length) return refuse([t("nothing")]);

  const day = date.toISOString().slice(0, 10);
  const stamp = now.toISOString().slice(0, 19);
  const xml = toPain008(entries, {
    creditorName: creditor.name,
    creditorIban: creditor.iban,
    creditorId: creditor.id,
    msgId: `HAVEWA-${stamp.replace(/\D/g, "")}`,
    createdAt: stamp,
    collectionDate: day,
  });
  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="sepa-lastschrift-${day}.xml"`,
    },
  });
}
