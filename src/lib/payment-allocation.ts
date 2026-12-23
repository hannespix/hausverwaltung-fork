// Zahlung auf offene Forderungen verteilen (reine Logik, in Cent): die älteste offene Forderung zuerst.

export const toCents = (euro: number) => Math.round(euro * 100);

export interface AllocationPlan {
  /** Forderungen mit zugewiesenem Betrag, in der übergebenen Reihenfolge; nur Beträge > 0 */
  allocations: { chargeId: string; cents: number }[];
  /** Rest ohne Forderung (Überzahlung) */
  restCents: number;
}

/** `charges` in der Reihenfolge, in der getilgt wird (älteste Fälligkeit zuerst), mit offenem Betrag in Cent. */
export function allocateOldestFirst(amountCents: number, charges: { id: string; openCents: number }[]): AllocationPlan {
  let left = Math.max(0, Math.round(amountCents));
  const allocations: AllocationPlan["allocations"] = [];
  for (const c of charges) {
    if (left === 0) break;
    const cents = Math.min(left, Math.max(0, Math.round(c.openCents)));
    if (cents === 0) continue;
    allocations.push({ chargeId: c.id, cents });
    left -= cents;
  }
  return { allocations, restCents: left };
}
