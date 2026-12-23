import { createDueOwnerReports } from "@/server/owner-report";

// Eigentümerberichte im Turnus: stündlich prüfen, ob für ein Objekt der Bericht des letzten Zeitraums fehlt.
const TICK_MS = 3_600_000;
const g = globalThis as unknown as { __havewaReportTimer?: ReturnType<typeof setInterval>; __havewaReportRunning?: boolean };

async function tick() {
  if (g.__havewaReportRunning) return;
  g.__havewaReportRunning = true;
  try {
    const n = await createDueOwnerReports();
    if (n) console.log(`[bericht] ${n} Eigentümerbericht(e) erstellt`);
  } catch (e) {
    console.warn("[bericht] Lauf fehlgeschlagen:", e instanceof Error ? e.message : e);
  } finally {
    g.__havewaReportRunning = false;
  }
}

/** Startet den Berichts-Job genau einmal pro Prozess. */
export function startReportScheduler() {
  if (g.__havewaReportTimer) return;
  g.__havewaReportTimer = setInterval(() => void tick(), TICK_MS);
  g.__havewaReportTimer.unref?.();
  setTimeout(() => void tick(), 60_000).unref?.();
}
