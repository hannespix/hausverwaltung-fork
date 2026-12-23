// Terminabstimmung: Vorschläge erzeugen und auswerten. Zeiten sind wie eingegeben gespeichert (naiv als UTC, wie Termine).
import { isWorkday } from "@/lib/holidays";

export const POLL_ROLES = ["MIETER", "HANDWERKER", "EIGENTUEMER", "VERWALTUNG", "SONSTIGE"] as const;
const TIMES = ["09:00", "13:00", "16:00"];

/** n Vorschläge an Werktagen ab übermorgen, abwechselnd vormittags, mittags und nachmittags. */
export function suggestSlots(now: Date, n = 3): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 2));
  for (; out.length < n; d.setUTCDate(d.getUTCDate() + 1)) if (isWorkday(d)) out.push(`${d.toISOString().slice(0, 10)}T${TIMES[out.length % TIMES.length]}`);
  return out;
}

export type PollSlotLike = { id: string; start: Date; answers: { participantId: string; yes: boolean }[] };
export type PollParticipantLike = { id: string; required: boolean; answeredAt: Date | null };
export type SlotResult = { id: string; start: Date; yes: number; no: number; open: number; requiredNo: number; requiredOpen: number; fits: boolean };

/** Stand je Vorschlag; fits = alle wichtigen Teilnehmer haben zugesagt. Beste zuerst, bei Gleichstand der frühere. */
export function evaluatePoll(slots: PollSlotLike[], participants: PollParticipantLike[]): SlotResult[] {
  return slots
    .map((s) => {
      const by = new Map(s.answers.map((a) => [a.participantId, a.yes]));
      const r = { id: s.id, start: s.start, yes: 0, no: 0, open: 0, requiredNo: 0, requiredOpen: 0, fits: false };
      for (const p of participants) {
        const a = by.get(p.id);
        if (a === undefined) {
          r.open++;
          if (p.required) r.requiredOpen++;
        } else if (a) r.yes++;
        else {
          r.no++;
          if (p.required) r.requiredNo++;
        }
      }
      r.fits = participants.length > 0 && !r.requiredNo && !r.requiredOpen;
      return r;
    })
    .sort((a, b) => Number(b.fits) - Number(a.fits) || a.requiredNo - b.requiredNo || b.yes - a.yes || +a.start - +b.start);
}

/** Alle haben geantwortet, aber kein Vorschlag passt: neue Zeiten nötig. */
export const pollStuck = (r: SlotResult[], participants: PollParticipantLike[]) => r.length > 0 && participants.length > 0 && participants.every((p) => p.answeredAt) && !r.some((s) => s.fits);
