// Next.js-Hook: läuft einmal beim Serverstart. Startet Hintergrund-Jobs, die nur
// im Node-Runtime Sinn ergeben (nicht Edge, nicht beim Build).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Alte Klartext-Zugangsdaten (KI, SMTP, IMAP) einmalig verschlüsseln, unabhängig von den Hintergrund-Jobs
  const { encryptStoredSecrets } = await import("./lib/stored-secrets");
  await encryptStoredSecrets().catch((e) => console.error("[secrets]", e instanceof Error ? e.message : e));
  if (process.env.HAVEWA_DISABLE_SCHEDULER === "1") return;
  const { startInboundScheduler } = await import("./lib/inbound-scheduler");
  startInboundScheduler();
  const { startBankScheduler } = await import("./lib/bank-scheduler");
  startBankScheduler();
  const { startLetterScheduler } = await import("./lib/letter-scheduler");
  startLetterScheduler();
  const { startOutboxScheduler } = await import("./lib/outbox-scheduler");
  startOutboxScheduler();
  const { startNotifyScheduler } = await import("./lib/notify-scheduler");
  startNotifyScheduler();
  const { startDocumentIndexScheduler } = await import("./lib/document-index");
  startDocumentIndexScheduler();
  const { startReportScheduler } = await import("./lib/report-scheduler");
  startReportScheduler();
}
