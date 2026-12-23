import { cache } from "react";
import { prisma } from "@/lib/prisma";

// Rolle, Mandant und Widerruf einer Sitzung kommen bei jeder Anfrage aus der Datenbank. Das JWT sagt nur,
// wer sich wann angemeldet hat: sonst gälten entzogene Rechte und gelöschte Benutzer bis zum Ablauf weiter.

/** Benutzer der Sitzung; je Anfrage einmal gelesen. */
export const sessionUser = cache((id: string) =>
  prisma.user.findUnique({
    where: { id },
    select: { name: true, email: true, role: true, tenantId: true, locale: true, superAdmin: true, sessionsRevokedAt: true },
  }),
);

/** Wurde die Sitzung (begonnen um loginAt in ms) nach dem Anmelden widerrufen? Ohne loginAt (alte Tokens) gilt jeder Widerruf. */
export function sessionRevoked(revokedAt: Date | null | undefined, loginAt: unknown): boolean {
  return !!revokedAt && revokedAt.getTime() > (typeof loginAt === "number" ? loginAt : 0);
}

/**
 * Eigene Passwortänderung: alle anderen Sitzungen enden, die laufende bekommt eine neue Anmeldezeit. Nur der Server
 * darf das auslösen (Einmal-Kennung), nicht der Browser über /api/auth/session. Next rendert die Seite noch in
 * derselben Anfrage mit dem alten Cookie neu, darum gilt das abgelöste Token noch einige Sekunden zum Lesen.
 */
export class SessionRenewal {
  private pending = new Set<string>();
  private replaced = new Map<string, number>();

  issue(): string {
    const id = crypto.randomUUID();
    this.pending.add(id);
    return id;
  }
  /** Erneuerung einlösen; false, wenn die Kennung nicht vom Server stammt oder schon benutzt ist */
  redeem(id: unknown, userId: string, loginAt: unknown, now = Date.now()): boolean {
    if (typeof id !== "string" || !this.pending.delete(id)) return false;
    for (const [k, until] of this.replaced) if (until < now) this.replaced.delete(k);
    this.replaced.set(`${userId}:${loginAt}`, now + 10_000);
    return true;
  }
  justReplaced(userId: string, loginAt: unknown, now = Date.now()): boolean {
    return (this.replaced.get(`${userId}:${loginAt}`) ?? 0) > now;
  }
}

// Next lädt Module je Bundle mehrfach: ein Stand für den ganzen Prozess
const g = globalThis as { havewaSessionRenewal?: SessionRenewal };
export const sessionRenewal = (g.havewaSessionRenewal ??= new SessionRenewal());
