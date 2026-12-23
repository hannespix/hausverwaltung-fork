import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { getDateLocale } from "@/lib/date-locale";
import { slotTime } from "@/lib/format";
import { verifyPollToken } from "@/lib/poll-token";
import { PollAnswer } from "@/components/poll-answer";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

// Öffentliche Seite eines Teilnehmers (signierter Link). Zeigt nur die eigenen Angaben, keine anderen Namen oder Antworten.
export default async function PollAnswerPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations();
  const df = await getDateLocale(await getLocale());
  const id = verifyPollToken(decodeURIComponent(token));
  const me = id
    ? await prisma.pollParticipant.findUnique({ where: { id }, include: { answers: true, poll: { include: { slots: { orderBy: { start: "asc" } }, appointment: { select: { start: true } } } } } })
    : null;
  const tenant = me ? await prisma.tenant.findUnique({ where: { id: me.poll.tenantId }, select: { name: true } }) : null;
  const p = me?.poll;
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-5 px-4 py-10">
      {!me || !p ? (
        <p>{t("pollAnswer.invalid")}</p>
      ) : (
        <>
          <header className="space-y-1">
            <p className="text-sm text-muted-foreground">{tenant?.name}</p>
            <h1 className="text-2xl font-semibold tracking-tight">{p.title}</h1>
            <p className="text-sm text-muted-foreground">{[p.location, t("pollAnswer.duration", { min: p.durationMin })].filter(Boolean).join(" · ")}</p>
            {p.note && <p className="text-sm whitespace-pre-wrap">{p.note}</p>}
          </header>
          {p.status === "OFFEN" ? (
            <PollAnswer
              token={decodeURIComponent(token)} name={me.name} answered={!!me.answeredAt} comment={me.comment ?? ""}
              slots={p.slots.map((s) => ({ id: s.id, label: slotTime(s.start, df), yes: me.answers.some((a) => a.slotId === s.id && a.yes) }))}
            />
          ) : (
            <p className="rounded-lg border p-4 font-medium">{p.status === "BESTAETIGT" && p.appointment ? t("pollAnswer.confirmed", { date: slotTime(p.appointment.start, df) }) : t("pollAnswer.closed")}</p>
          )}
        </>
      )}
    </main>
  );
}
