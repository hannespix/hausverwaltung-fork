// Bremse gegen das Durchprobieren von Passwörtern und Codes. Ein Prozess (NAS-Betrieb), daher im Speicher;
// nach einem Neustart beginnt die Zählung neu.

const MIN = 60_000;

export type Rule = {
  /** so viele Fehlversuche ohne Wartezeit */
  free: number;
  /** längste Wartezeit; sie verdoppelt sich ab einer Minute je weiterem Fehlversuch */
  maxWait: number;
};

/** Eine Person an einem Gerät bzw. Anschluss */
export const PAIR_RULE: Rule = { free: 5, maxWait: 15 * MIN };
/** Ein Konto über alle Adressen: greift, wenn die Adresse gewechselt oder gefälscht wird. Kurz, damit Dritte niemanden dauerhaft aussperren. */
export const ACCOUNT_RULE: Rule = { free: 20, maxWait: 5 * MIN };
/** Eine Adresse über alle Konten */
export const ADDRESS_RULE: Rule = { free: 50, maxWait: 5 * MIN };

/** Nach so langer Ruhe ist ein Zähler vergessen. */
const FORGET = 60 * MIN;

type Entry = { fails: number; until: number; last: number };
export type Check = { key: string; rule: Rule };

export class LoginThrottle {
  private entries = new Map<string, Entry>();

  /**
   * Versuch anmelden. Er zählt sofort als Fehlversuch, damit viele gleichzeitige Anfragen nicht alle vor der
   * ersten Buchung durchrutschen; success() bzw. undo() nehmen ihn zurück. Gesperrt: null, der Versuch zählt
   * dann nicht und verlängert die Wartezeit nicht.
   */
  begin(checks: Check[], now = Date.now()): { success: () => void; undo: () => void } | null {
    this.prune(now);
    if (checks.some((c) => (this.entries.get(c.key)?.until ?? 0) > now)) return null;
    const before = checks.map((c) => ({ key: c.key, until: this.entries.get(c.key)?.until ?? 0 }));
    for (const { key, rule } of checks) {
      const fails = (this.entries.get(key)?.fails ?? 0) + 1;
      const over = fails - rule.free;
      this.entries.set(key, { fails, last: now, until: over < 0 ? 0 : now + Math.min(rule.maxWait, MIN * 2 ** Math.min(over, 20)) });
    }
    const undo = () => {
      for (const b of before) {
        const e = this.entries.get(b.key);
        if (e) this.entries.set(b.key, { ...e, fails: Math.max(0, e.fails - 1), until: b.until });
      }
    };
    return {
      undo,
      // Anmeldung gelungen: der eigene Zähler (erster Eintrag) beginnt neu, die übergreifenden zählen nur diesen Versuch nicht
      success: () => { undo(); this.entries.delete(checks[0].key); },
    };
  }

  private prune(now: number) {
    for (const [k, e] of this.entries) if (now - e.last > FORGET && e.until <= now) this.entries.delete(k);
  }
}

// Next lädt Module je Bundle mehrfach: ein Zähler für den ganzen Prozess
const g = globalThis as { havewaLoginThrottle?: LoginThrottle };
export const loginThrottle = (g.havewaLoginThrottle ??= new LoginThrottle());

/** Adresse des Aufrufers: letzter Eintrag von X-Forwarded-For (den setzt der nächste Proxy, frühere kann der Aufrufer erfinden). */
export function clientAddress(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unbekannt";
}
