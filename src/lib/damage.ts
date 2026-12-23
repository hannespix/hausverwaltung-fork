// Schäden: Art und Dringlichkeit aus dem Text, Lösungsvorschlag in Schritten, Angebotsvergleich.
import { norm } from "@/lib/text-read";

export const DAMAGE_KINDS = ["GAS", "HEIZUNG", "WASSER", "STROM", "FENSTER", "SCHLUESSEL", "SCHIMMEL", "LAERM", "AUFZUG", "MUELL", "DACH", "SONST"] as const;
export type DamageKind = (typeof DAMAGE_KINDS)[number];

// Reihenfolge = Vorrang: Gasgeruch vor Heizung, Schimmel vor Wasser („feuchte Wand“)
const RULES: [DamageKind, RegExp][] = [
  ["GAS", /gasgeruch|riech\w*( \w+){0,4} nach gas\b|gasleck|gas ausgetreten/],
  ["SCHIMMEL", /schimmel|stockfleck|feuchte (wand|ecke)/],
  ["AUFZUG", /aufzug|fahrstuhl|\blift\b/],
  ["HEIZUNG", /heizung|heizkoerper|thermostat|therme|kein warmwasser|warmes wasser|wohnung (ist )?kalt/],
  ["WASSER", /wasser|rohrbruch|undicht|leck|tropf|abfluss|verstopf|toilette|spuelkasten|ueberschwemm/],
  ["STROM", /strom|sicherung|steckdose|elektr|licht|lampe|fi-schalter|kurzschluss/],
  ["DACH", /\bdach|ziegel|regenrinne|dachrinne|sturmschaden/],
  ["SCHLUESSEL", /schluessel|schloss|ausgesperrt|schliessanlage/],
  ["FENSTER", /fenster|scheibe|rolll?aden|balkontuer|haustuer|wohnungstuer/],
  ["LAERM", /laerm|ruhestoer|zu laut|laute musik|party/],
  ["MUELL", /muell|sperrmuell|tonne|unrat/],
];
export function damageKind(text: string): DamageKind {
  const t = norm(text);
  return RULES.find(([, re]) => re.test(t))?.[0] ?? "SONST";
}

const EMERGENCY = /gasgeruch|riech\w*( \w+){0,4} nach gas\b|gasleck|rohrbruch|steht unter wasser|laeuft wasser|wasser laeuft|ueberschwemm|brand\b|brennt|rauch\b|schmor|eingeschlossen|steckt (im|jemand)|kurzschluss|einbruch|notfall/;
/** HOCH bei Gefahr oder Heizungsausfall in der Heizperiode, NIEDRIG bei Lärm/Müll, sonst MITTEL. */
export function damagePriority(text: string, now: Date): "HOCH" | "MITTEL" | "NIEDRIG" {
  const t = norm(text);
  if (EMERGENCY.test(t)) return "HOCH";
  const kind = damageKind(text);
  const winter = now.getUTCMonth() >= 9 || now.getUTCMonth() <= 3;
  if (kind === "HEIZUNG" && winter && /ausgefallen|defekt|kaputt|geht nicht|funktioniert nicht|kein|kalt/.test(t)) return "HOCH";
  if (kind === "AUFZUG" && /defekt|steht|kaputt|geht nicht/.test(t)) return "HOCH";
  if (/nicht eilig|bei gelegenheit|irgendwann/.test(t) || kind === "MUELL" || kind === "LAERM") return "NIEDRIG";
  return "MITTEL";
}

/** Schritte je Schadensart; Texte: damageStep.<KIND>.<n>. */
export const DAMAGE_STEPS: Record<DamageKind, number> = {
  GAS: 3, HEIZUNG: 3, WASSER: 4, STROM: 3, FENSTER: 3, SCHLUESSEL: 3, SCHIMMEL: 4, LAERM: 3, AUFZUG: 3, MUELL: 3, DACH: 3, SONST: 3,
};

/** Gewerke, die zu einer Schadensart passen, für den Vorschlag eines Handwerkers. */
const TRADES: Partial<Record<DamageKind, RegExp>> = {
  GAS: /gas|heizung|sanitaer|shk|installat/, HEIZUNG: /heizung|sanitaer|shk|installat/, WASSER: /sanitaer|shk|installat|rohr|abfluss|klempner/,
  STROM: /elektr/, FENSTER: /fenster|tischler|schreiner|glas|tuer|rolll?aden/, SCHLUESSEL: /schluessel|schloss|sicherheit/,
  SCHIMMEL: /maler|trocknung|schimmel|bau/, AUFZUG: /aufzug|lift/, MUELL: /entsorg|hausmeister|reinig|hauswart/, DACH: /dach|spengler|klempner/, SONST: /hausmeister|hauswart/,
};
export function matchContractors<T extends { trade: string }>(kind: DamageKind, list: T[]): T[] {
  const re = TRADES[kind];
  return re ? list.filter((c) => re.test(norm(c.trade))) : [];
}

// ---------- Angebote ----------

export type OfferInput = { id: string; company: string; amount: number; items: string | null; startDate: Date | null; warrantyYears: number | null; fixedPrice: boolean };
export type OfferReason =
  | { code: "cheapest" }
  | { code: "dearer"; amount: number; pct: number }
  | { code: "earliest" }
  | { code: "warranty"; years: number }
  | { code: "missing"; items: string }
  | { code: "estimate" }
  | { code: "noItems" };
export type OfferRank<T> = { offer: T; score: number; reasons: OfferReason[]; incomplete: boolean };

const STOP = new Set(["inklusive", "sowie", "gesamt", "stueck", "pauschal", "material", "arbeitszeit", "netto", "brutto", "einschl", "diverse", "leistung", "leistungen"]);
const itemWords = (s: string | null) => [...new Set((s ?? "").split(/[^\p{L}]+/u).filter((w) => w.length > 4 && !STOP.has(norm(w))))];

/**
 * Angebote in Rangfolge. Preis zählt am meisten (70 Punkte im Verhältnis zum günstigsten), dazu früher Beginn (10),
 * Gewährleistung (bis 8); Abzug für fehlende Leistungen (je 5, höchstens 20) und Kostenvoranschlag ohne Festpreis (5).
 * Fehlend = eine Leistung, die mehr als die Hälfte der übrigen Angebote nennt.
 */
export function compareOffers<T extends OfferInput>(offers: T[]): OfferRank<T>[] {
  const list = offers.filter((o) => o.amount > 0);
  if (!list.length) return [];
  const min = Math.min(...list.map((o) => o.amount));
  const starts = list.flatMap((o) => (o.startDate ? [+o.startDate] : []));
  const first = Math.min(...starts);
  const text = new Map(list.map((o) => [o.id, norm(o.items)]));
  const words = new Map<string, string>(); // normalisiert → Schreibweise
  for (const o of list) for (const w of itemWords(o.items)) if (!words.has(norm(w))) words.set(norm(w), w);
  return list
    .map((o) => {
      const reasons: OfferReason[] = [];
      let score = (min / o.amount) * 70;
      if (list.length > 1) reasons.push(o.amount === min ? { code: "cheapest" } : { code: "dearer", amount: Math.round((o.amount - min) * 100) / 100, pct: Math.round((o.amount / min - 1) * 100) });
      if (o.startDate && +o.startDate === first && starts.length > 1 && starts.some((s) => s !== first)) {
        score += 10;
        reasons.push({ code: "earliest" });
      }
      if (o.warrantyYears) {
        score += Math.min(8, o.warrantyYears);
        reasons.push({ code: "warranty", years: o.warrantyYears });
      }
      let missing: string[] = [];
      const others = list.filter((x) => x.id !== o.id && x.items?.trim());
      if (!o.items?.trim()) {
        if (others.length) reasons.push({ code: "noItems" });
      } else if (others.length) {
        const own = text.get(o.id)!;
        missing = [...words].filter(([w]) => !own.includes(w) && others.filter((x) => text.get(x.id)!.includes(w)).length > others.length / 2).map(([, w]) => w);
        // bei nur zwei Angeboten ist jede abweichende Formulierung „fehlend“: dann nur melden, nicht abziehen
        if (missing.length) {
          if (others.length > 1) score -= Math.min(20, 5 * missing.length);
          // ganze Position nennen („Anlage entlüften“), nicht das einzelne Wort
          const parts = others.flatMap((x) => x.items!.split(/[\n;,]+/)).map((s) => s.trim());
          const named = missing.map((w) => parts.find((s) => s.length <= 60 && norm(s).includes(norm(w))) ?? w);
          reasons.push({ code: "missing", items: [...new Set(named)].slice(0, 5).join(", ") });
        }
      }
      if (!o.fixedPrice) {
        score -= 5;
        reasons.push({ code: "estimate" });
      }
      return { offer: o, score: Math.max(0, Math.round(score)), reasons, incomplete: missing.length > 0 || (!o.items?.trim() && others.length > 0) };
    })
    .sort((a, b) => b.score - a.score || a.offer.amount - b.offer.amount);
}
