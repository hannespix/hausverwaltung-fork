import type { LetterOptions, LetterProvider } from "@/server/letters";

// Felder des Versand-Formulars (ShippingFields) auslesen, für Briefe und Mahnlauf.

/** Gewählter Anbieter aus dem Versand-Formular (ShippingFields), auch für den Mahnlauf. */
export function providerOf(fd: FormData): LetterProvider | null {
  const p = String(fd.get("provider") ?? "");
  return p === "PINGEN" || p === "EPOST" ? p : null;
}

/** Versandoptionen aus dem Formular; „Versandart“ wird je Anbieter übersetzt. */
export function optionsOf(fd: FormData, provider: LetterProvider): LetterOptions {
  const mode = String(fd.get("mode") ?? ""); // standard | fast | registered
  return {
    color: fd.get("color") === "on",
    duplex: fd.get("duplex") === "on",
    ...(provider === "PINGEN"
      ? { product: mode === "fast" ? "fast" : mode === "registered" ? "registered" : "cheap" }
      : { registered: mode === "registered" ? "Einwurf Einschreiben" : null }),
  };
}
