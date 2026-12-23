// Objektkontrolle: Prüfpunkte des Rundgangs. Texte: inspection.item.<key>.
export const INSPECTION_ITEMS = [
  "paths", "facade", "roof", "gutters", "entrance", "mailboxes", "stairs", "lighting", "escape", "fire", "smoke", "elevator", "cellar", "heating", "leaks", "waste", "garden", "playground", "garage", "meters",
] as const;
/** Punkte, die nur bei passender Ausstattung sinnvoll sind; sonst lassen sie sich auf „entfällt“ (OK) setzen. */
export function inspectionTemplate(p: { hasElevator: boolean }): string[] {
  return INSPECTION_ITEMS.filter((k) => k !== "elevator" || p.hasElevator);
}
export const RATINGS = ["OFFEN", "OK", "MANGEL", "GEFAHR"] as const;
