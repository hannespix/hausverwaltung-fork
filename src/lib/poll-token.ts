import { createHmac, timingSafeEqual } from "node:crypto";

// Link für Teilnehmer ohne Anmeldung: „<Teilnehmer-ID>.<Signatur>“. Nichts Geheimes in der Datenbank, der Link lässt
// sich jederzeit wieder anzeigen. Schlüssel aus AUTH_SECRET, mit eigenem Zweck getrennt von anderen Verwendungen.
function sign(id: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret && process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET ist nicht gesetzt");
  return createHmac("sha256", `havewa-poll-v1:${secret ?? "dev"}`).update(id).digest("base64url").slice(0, 27);
}
export const pollToken = (participantId: string) => `${participantId}.${sign(participantId)}`;

/** Teilnehmer-ID aus einem Link oder null, wenn die Signatur nicht stimmt. */
export function verifyPollToken(token: string): string | null {
  const [id, sig, rest] = token.split(".");
  if (!id || !sig || rest !== undefined) return null;
  const want = Buffer.from(sign(id));
  const got = Buffer.from(sig);
  return got.length === want.length && timingSafeEqual(got, want) ? id : null;
}
