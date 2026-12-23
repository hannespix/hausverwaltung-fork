import { Check, CircleHelp, X } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import type { Prisma } from "@prisma/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ActionButton } from "@/components/action-button";
import { getDateLocale } from "@/lib/date-locale";
import { slotTime } from "@/lib/format";
import { evaluatePoll, pollStuck } from "@/lib/poll";
import { pollToken } from "@/lib/poll-token";
import { Link } from "@/i18n/navigation";
import { cancelPoll, confirmPoll, remindPoll } from "@/server/actions/polls";

export const pollInclude = { slots: { include: { answers: true } }, participants: { orderBy: { name: "asc" } }, appointment: { select: { start: true } }, ticket: { select: { id: true, title: true } } } satisfies Prisma.AppointmentPollInclude;
export type PollData = Prisma.AppointmentPollGetPayload<{ include: typeof pollInclude }>;

/** Stand einer Terminabstimmung: Termine in Rangfolge, wer kann, wer fehlt. */
export async function PollCard({ poll, canWrite, showTicket }: { poll: PollData; canWrite: boolean; showTicket?: boolean }) {
  const t = await getTranslations();
  const df = await getDateLocale(await getLocale());
  const open = poll.status === "OFFEN";
  const ranked = evaluatePoll(poll.slots, poll.participants);
  const answer = new Map(poll.slots.flatMap((s) => s.answers.map((a) => [`${s.id}|${a.participantId}`, a.yes])));
  const waiting = poll.participants.filter((p) => !p.answeredAt);
  return (
    <Card id={poll.id}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
        <div className="min-w-0">
          <CardTitle className="text-base">{poll.title}</CardTitle>
          <p className="text-sm text-muted-foreground">{[poll.location, `${poll.durationMin} min`].filter(Boolean).join(" · ")}</p>
          {showTicket && poll.ticket && <Link href={`/tickets/${poll.ticket.id}`} className="text-sm hover:underline">{poll.ticket.title}</Link>}
        </div>
        <Badge variant={poll.status === "BESTAETIGT" ? "default" : "outline"}>{t(`poll.status.${poll.status}`)}</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {poll.status === "BESTAETIGT" && poll.appointment && <p className="font-medium">{slotTime(poll.appointment.start, df)}</p>}
        {open && pollStuck(ranked, poll.participants) && <p className="text-sm text-amber-700 dark:text-amber-400">{t("poll.stuck")}</p>}
        {open && ranked.map((s, i) => (
          <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
            <div className="space-y-1">
              <div className="text-sm font-medium">{slotTime(s.start, df)}{i === 0 && s.fits && <Badge className="ml-2">{t("poll.best")}</Badge>}</div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {poll.participants.map((p) => {
                  const a = answer.get(`${s.id}|${p.id}`);
                  const Icon = a === undefined ? CircleHelp : a ? Check : X;
                  return <span key={p.id} className={`inline-flex items-center gap-1 ${a === false ? "text-destructive" : a ? "" : "text-muted-foreground"}`}><Icon className="size-3.5" aria-hidden />{p.name}<span className="sr-only">: {t(a === undefined ? "poll.noAnswer" : a ? "poll.yes" : "poll.no")}</span></span>;
                })}
              </div>
            </div>
            {canWrite && <ActionButton action={confirmPoll} fields={{ id: poll.id, slotId: s.id }} size="sm" variant={i === 0 && s.fits ? "default" : "outline"}>{t("poll.confirm")}</ActionButton>}
          </div>
        ))}
        {poll.participants.some((p) => p.comment) && (
          <ul className="space-y-1 text-sm">{poll.participants.filter((p) => p.comment).map((p) => <li key={p.id}><span className="font-medium">{p.name}:</span> {p.comment}</li>)}</ul>
        )}
        {open && canWrite && (
          <div className="flex flex-wrap items-start gap-2 border-t pt-3">
            {waiting.map((p) => (
              // Antwort am Telefon: Verwaltung trägt sie über denselben Link ein
              <Button key={p.id} variant="outline" size="sm" render={<Link href={`/termin/${pollToken(p.id)}`} target="_blank" />}>{t("poll.answerFor", { name: p.name })}</Button>
            ))}
            {waiting.some((p) => p.email) && <ActionButton action={remindPoll} fields={{ id: poll.id }} size="sm" variant="outline">{t("poll.remind")}</ActionButton>}
            <form action={cancelPoll}><input type="hidden" name="id" value={poll.id} /><Button type="submit" size="sm" variant="ghost">{t("poll.cancel")}</Button></form>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
