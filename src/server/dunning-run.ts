import "server-only";
import { getLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import type { SessionUser } from "@/lib/rbac";
import { DUNNING_FEE } from "@/lib/dunning";
import { collectiveLetterBody, collectiveTitle, collectiveTotal, planDunning } from "@/lib/dunning-run";
import { date, money } from "@/lib/format";
import { getDateLocale } from "@/lib/date-locale";
import { mergeLetterPdf } from "@/lib/pdf-merge";
import { readFile, saveFile } from "@/lib/storage";
import { MAX_RECIPIENT_LINES } from "@/server/letter-pdf";
import {
  buildLetterPdf, letterRecipients, paymentAccount, renderLetterPdf, senderLines, tenantContact, tenantGreeting, type LetterOptions, type LetterProvider,
} from "@/server/letters";
import { overdueItems } from "@/server/open-items";
import { queueEmails, queueLetter, type QueueResult } from "@/server/outbox";

// Sammelmahnung: je Vertrag ein Schreiben über alle jetzt fälligen Mahnstufen, per E-Mail oder als Brief über den
// vorhandenen Postausgang bzw. die Briefablage.

export type DunningChannel = "EMAIL" | "LETTER";

export interface DunningRunResult {
  /** gemahnte Verträge */
  dunned: number;
  emails: number;
  letters: number;
  /** Name und Grund je übersprungenem Vertrag */
  skipped: string[];
  notices: QueueResult[];
  /** alle Briefe zum Drucken in einem PDF (nur ohne Briefanbieter) */
  printDocumentId: string | null;
}

export async function runDunning(
  user: SessionUser,
  leaseIds: string[],
  o: { channel: DunningChannel; provider: LetterProvider | null; options?: LetterOptions },
): Promise<DunningRunResult> {
  const tenantId = user.tenantId;
  const now = new Date();
  const [items, leases, tenant, account, typeLabel] = await Promise.all([
    overdueItems(tenantId, { leaseIds, now }),
    prisma.lease.findMany({
      where: { tenantId, id: { in: leaseIds } },
      select: {
        id: true,
        unit: { select: { id: true, label: true, building: { select: { property: { select: { id: true, name: true, city: true } } } } } },
        renters: { select: { person: { select: { id: true, firstName: true, lastName: true, salutation: true, email: true } } } },
      },
    }),
    prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true, currency: true, address: true, phone: true, email: true, smtpFrom: true } }),
    paymentAccount(tenantId),
    getTranslations({ locale: "de", namespace: "chargeType" }), // Mahnungen sind deutschsprachig
  ]);
  const today = date(now, await getDateLocale(await getLocale()));
  const out: DunningRunResult = { dunned: 0, emails: 0, letters: 0, skipped: [], notices: [], printDocumentId: null };
  const mails: string[] = [];
  const letterIds: string[] = [];

  for (const lease of leases) {
    const names = lease.renters.map((r) => `${r.person.firstName} ${r.person.lastName}`.trim());
    const property = lease.unit.building.property;
    const who = names.join(", ") || `${property.name} ${lease.unit.label}`;
    const mine = items.filter((i) => i.leaseId === lease.id);
    const plan = planDunning(mine, now);
    if (plan.items.length === 0) {
      out.skipped.push(`${who}: ${plan.from ? `nächste Mahnstufe ab ${date(plan.from)}` : mine.length ? "höchste Mahnstufe erreicht" : "nichts überfällig"}`);
      continue;
    }
    const first = lease.renters[0]?.person;
    if (!first) {
      out.skipped.push(`${who}: kein Mieter am Vertrag`);
      continue;
    }
    const mailTo = o.channel === "EMAIL" ? lease.renters.map((r) => r.person).find((p) => p.email?.trim()) : undefined;
    const address = (await letterRecipients(tenantId, [first.id]))[0]?.address ?? [];
    if (!mailTo && address.length < 3) {
      out.skipped.push(`${who}: ${o.channel === "EMAIL" ? "weder E-Mail-Adresse noch Anschrift" : "keine Anschrift"} hinterlegt`);
      continue;
    }

    // Gebühr einmal je Schreiben (nur der tatsächliche Aufwand), am Posten mit der höchsten Stufe
    const feeFor = plan.items.find((i) => i.level === plan.level)!.id;
    const fee = DUNNING_FEE[plan.level] ?? 0;
    const noticeIds = await createNotices(tenantId, plan.items, now, (id) => (id === feeFor ? fee : 0));
    if (!noticeIds) {
      out.skipped.push(`${who}: wurde gerade schon gemahnt`);
      continue;
    }
    try {
      const charges = await prisma.charge.findMany({
        where: { tenantId, id: { in: plan.items.map((i) => i.id) } },
        select: { id: true, type: true, period: true, dueDate: true },
        orderBy: [{ dueDate: "asc" }, { period: "asc" }, { type: "asc" }],
      });
      const input = {
        level: plan.level,
        propertyName: property.name,
        unitLabel: lease.unit.label,
        renterName: names.join(" und "),
        greeting: await tenantGreeting(tenantId, lease.renters.map((r) => r.person)),
        tenantName: tenant.name,
        currency: tenant.currency,
        tenantContact: tenantContact(tenant),
        fee,
        iban: account?.iban,
        holder: account ? tenant.name : null,
        positions: charges.map((c) => ({ label: typeLabel(c.type), period: c.period, dueDate: c.dueDate, open: mine.find((i) => i.id === c.id)!.open })),
      };
      const title = collectiveTitle(plan.level);
      const subject = `${title} · ${property.name} ${lease.unit.label}`;
      const recipient = [names.join(" und ").length <= 50 ? names.join(" und ") : address[0], ...address.slice(1)].slice(0, MAX_RECIPIENT_LINES);
      const place = senderLines(tenant.address).city || property.city;

      if (mailTo) {
        const pdf = await buildLetterPdf(tenantId, { recipient, subject, body: collectiveLetterBody(input), place, date: today });
        const name = `${title} - ${lease.unit.label}.pdf`;
        const doc = await prisma.document.create({
          data: {
            tenantId, propertyId: property.id, unitId: lease.unit.id, leaseId: lease.id,
            name, category: "BRIEF", mime: "application/pdf", size: pdf.length, storageKey: await saveFile(pdf, name),
          },
        });
        const msg = await prisma.emailMessage.create({
          data: {
            tenantId, toAddress: mailTo.email!, subject, status: "ENTWURF",
            body: `${input.greeting},\n\nanbei unsere ${title} über ${money(collectiveTotal(input), "de", tenant.currency)}.\n\nMit freundlichen Grüßen\n${tenant.name}`,
            attachments: { create: [{ documentId: doc.id }] },
          },
        });
        mails.push(msg.id);
        out.emails++;
      } else {
        const letter = await prisma.letter.create({
          data: {
            tenantId, personId: first.id, recipient: recipient.join("\n"), subject, body: collectiveLetterBody(input), sentById: user.id,
            place, letterDate: today, statusEvents: { create: { status: "ENTWURF" } },
          },
        });
        await renderLetterPdf(tenantId, letter.id, property.id);
        letterIds.push(letter.id);
        out.letters++;
      }
      out.dunned++;
      await audit(user, "CREATE", "DunningNotice", lease.id, `${subject}: ${money(collectiveTotal(input), "de", tenant.currency)}`);
    } catch (e) {
      // Ohne Schreiben keine Mahnstufe: sonst sperrt die 14-Tage-Frist eine Mahnung, die nie hinausging
      await prisma.dunningNotice.deleteMany({ where: { tenantId, id: { in: noticeIds } } });
      out.skipped.push(`${who}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (mails.length) out.notices.push(await queueEmails(tenantId, mails, user));
  if (o.provider) for (const id of letterIds) out.notices.push(await queueLetter(tenantId, id, o.provider, o.options ?? {}, user));
  else if (letterIds.length) out.printDocumentId = await printAll(tenantId, letterIds, today);
  return out;
}

/** Mahnstufen anlegen; null, wenn ein gleichzeitiger Lauf einen der Posten schon gemahnt hat. */
async function createNotices(tenantId: string, items: { id: string; level: number }[], now: Date, fee: (id: string) => number): Promise<string[] | null> {
  return prisma.$transaction(async (tx) => {
    const ids = items.map((i) => i.id);
    await tx.$queryRaw`SELECT id FROM "Charge" WHERE "tenantId" = ${tenantId} AND id = ANY(${ids}) ORDER BY id FOR UPDATE`;
    const levels = new Map(
      (await tx.dunningNotice.groupBy({ by: ["chargeId"], where: { tenantId, chargeId: { in: ids } }, _max: { level: true } })).map((g) => [g.chargeId, g._max.level ?? 0]),
    );
    if (items.some((i) => (levels.get(i.id) ?? 0) !== i.level - 1)) return null;
    const rows = await tx.dunningNotice.createManyAndReturn({
      data: items.map((i) => ({ tenantId, chargeId: i.id, level: i.level, date: now, fee: fee(i.id) })),
      select: { id: true },
    });
    return rows.map((r) => r.id);
  });
}

/** Alle Brief-PDFs des Laufs hintereinander als ein Dokument zum Drucken. */
async function printAll(tenantId: string, letterIds: string[], today: string): Promise<string | null> {
  const letters = await prisma.letter.findMany({ where: { tenantId, id: { in: letterIds } }, select: { id: true, document: { select: { storageKey: true } } } });
  const keys = letterIds.flatMap((id) => letters.find((l) => l.id === id)?.document?.storageKey ?? []);
  if (keys.length === 0) return null;
  const [head, ...rest] = await Promise.all(keys.map((k) => readFile(k)));
  const pdf = await mergeLetterPdf(head, rest);
  const name = `Mahnlauf ${today}.pdf`;
  const doc = await prisma.document.create({
    data: { tenantId, name, category: "BRIEF", mime: "application/pdf", size: pdf.length, storageKey: await saveFile(pdf, name) },
    select: { id: true },
  });
  return doc.id;
}
