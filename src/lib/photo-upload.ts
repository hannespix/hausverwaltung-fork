// Fotos aus dem Portal prüfen: Typ am Dateiinhalt erkennen (Name und Browser-Angabe sind frei wählbar), Größe und Anzahl begrenzen.

export const MAX_PHOTOS = 5;
export const MAX_PHOTO_MB = 15;
export const MAX_PHOTO_BYTES = MAX_PHOTO_MB * 1024 * 1024;
/** Auswahl im Dateidialog; geprüft wird auf dem Server. */
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";

export interface PhotoType {
  mime: string;
  ext: string;
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** Bildtyp nach den ersten Bytes; null = kein erlaubtes Foto (auch SVG und HTML nicht). */
export function photoType(b: Uint8Array): PhotoType | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: ".jpg" };
  if (b[0] === 0x89 && ascii(b, 1, 4) === "PNG" && b[4] === 0x0d && b[5] === 0x0a) return { mime: "image/png", ext: ".png" };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { mime: "image/webp", ext: ".webp" };
  if (ascii(b, 4, 8) === "ftyp" && ["heic", "heix", "hevc", "mif1", "msf1", "heim", "heis"].includes(ascii(b, 8, 12))) return { mime: "image/heic", ext: ".heic" };
  return null;
}

/** Anzahl und Größe prüfen, bevor Dateien gelesen werden. null = in Ordnung, sonst Fehlertext. */
export function checkPhotos(files: { name: string; size: number }[]): string | null {
  if (files.length > MAX_PHOTOS) return `Höchstens ${MAX_PHOTOS} Fotos je Meldung`;
  const big = files.find((f) => f.size > MAX_PHOTO_BYTES);
  return big ? `„${big.name}“ ist zu groß (max. ${MAX_PHOTO_MB} MB)` : null;
}
