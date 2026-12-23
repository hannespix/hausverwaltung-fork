// Rechtsänderungen für Vermieter und Verwalter, dem Bestand zugeordnet. Die Liste wird mit der App gepflegt: neuer Eintrag =
// neuer Schlüssel, Texte unter law.<key>.title/.text/.todo, dazu Quelle und Regel, wen es betrifft. Keine Rechtsberatung.
import type { EnergySource } from "@/lib/energy";

export const LAW_STAND = "2026-12-23";

export type LawProperty = {
  id: string; name: string; weg: boolean; homes: number; commercial: number; buildYear: number | null; rentCapPercent: number;
  source: EnergySource; centralHotWater: boolean; heatingYear: number | null; energyValidUntil: string | null; oldMeters: boolean;
  hasIndexLease: boolean; hasCableCosts: boolean; hasLegionellaDate: boolean; heatingDueBy: number | null;
};
export type LawEntry = {
  key: string; from: string | null; state: "INKRAFT" | "KUENFTIG" | "BESCHLOSSEN"; norm: string; url: string; href?: string;
  affects: (p: LawProperty, today: string) => boolean;
};

const G = "https://www.gesetze-im-internet.de/";
const fossil = (p: LawProperty) => p.source === "GAS" || p.source === "OEL";
const plusDays = (iso: string, n: number) => new Date(+new Date(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const LAWS: LawEntry[] = [
  { key: "remoteMeters", from: "2026-12-31", state: "INKRAFT", norm: "§§ 5, 12 HeizkostenV", url: `${G}heizkostenv/__5.html`, href: "/properties", affects: (p) => p.oldMeters },
  { key: "indexRent", from: null, state: "BESCHLOSSEN", norm: "§ 557b BGB", url: "https://www.bundestag.de/dokumente/textarchiv/2026/kw51-de-mietrecht-1245302", href: "/rent-increases", affects: (p) => !p.weg && p.hasIndexLease && p.rentCapPercent === 15 },
  { key: "energyCertificate", from: "2027-01-01", state: "KUENFTIG", norm: "§ 80 GModG", url: "https://www.weg-seminare.de/aktuelles/energieausweis-2027", affects: (p, today) => !p.energyValidUntil || p.energyValidUntil < plusDays(today, 400) },
  { key: "heatingCheck", from: "2027-09-30", state: "INKRAFT", norm: "§ 60b GModG", url: `${G}geg/__60b.html`, affects: (p) => p.homes >= 6 && p.source !== "WAERMEPUMPE" && p.source !== "FERNWAERME" && (p.heatingYear ? p.heatingYear < 2010 : !!p.buildYear && p.buildYear < 2010) },
  { key: "co2Price", from: "2027-01-01", state: "INKRAFT", norm: "§ 10 BEHG", url: "https://www.dehst.de/DE/Publikationen/Recht/Rechtsgrundlagen/_docs/nehs/behg_artikel.html", affects: fossil },
  { key: "newFossilHeating", from: "2028-01-01", state: "KUENFTIG", norm: "§§ 5a ff. CO2KostAufG", url: "https://www.buzer.de/gesetz/15601/v340646-2026-07-29.htm", href: "/maintenance-plan", affects: (p, today) => fossil(p) && (p.heatingDueBy == null || p.heatingDueBy < Number(today.slice(0, 4)) + 6) },
  { key: "virtualMeetings", from: "2027-12-31", state: "INKRAFT", norm: "§ 48 Abs. 6 WEG", url: `${G}woeigg/__48.html`, href: "/meetings", affects: (p) => p.weg },
  { key: "legionella", from: null, state: "INKRAFT", norm: "§ 31 TrinkwV", url: `${G}trinkwv_2023/__31.html`, href: "/tickets", affects: (p) => p.homes > 2 && p.centralHotWater && !p.hasLegionellaDate },
  { key: "eInvoice", from: "2027-01-01", state: "INKRAFT", norm: "§ 27 Abs. 38 UStG", url: "https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html", affects: (p) => !p.weg && p.commercial > 0 },
  { key: "cable", from: "2024-07-01", state: "INKRAFT", norm: "§ 2 Nr. 15 BetrKV", url: "https://www.verbraucherzentrale.de/nebenkostenprivileg", href: "/statements", affects: (p) => !p.weg && p.hasCableCosts },
];

/** Änderungen mit betroffenen Objekten; done = am Objekt erledigt. Offene zuerst, dann nach Datum. */
export function matchLaws(props: LawProperty[], done: Set<string>, today: string) {
  return LAWS.map((l) => {
    const hit = props.filter((p) => l.affects(p, today) || done.has(`${p.id}|${l.key}`));
    const properties = hit.map((p) => ({ id: p.id, name: p.name, done: done.has(`${p.id}|${l.key}`) }));
    return { key: l.key, from: l.from, state: l.state, norm: l.norm, url: l.url, href: l.href, properties, open: properties.filter((p) => !p.done).length };
  }).sort((a, b) => Number(b.open > 0) - Number(a.open > 0) || (a.from ?? "0").localeCompare(b.from ?? "0"));
}
