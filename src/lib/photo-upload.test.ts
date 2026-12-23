import { describe, expect, it } from "vitest";
import { checkPhotos, MAX_PHOTO_BYTES, photoType } from "./photo-upload";

const bytes = (...parts: (number | string)[]) => {
  const out = parts.flatMap((p) => (typeof p === "number" ? [p] : [...p].map((c) => c.charCodeAt(0))));
  return new Uint8Array([...out, ...new Array(Math.max(0, 16 - out.length)).fill(0)]);
};

describe("photoType", () => {
  it("erkennt Fotos am Inhalt", () => {
    expect(photoType(bytes(0xff, 0xd8, 0xff, 0xe0))?.mime).toBe("image/jpeg");
    expect(photoType(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a))?.mime).toBe("image/png");
    expect(photoType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))?.mime).toBe("image/webp");
    expect(photoType(bytes(0, 0, 0, 24, "ftypheic"))?.mime).toBe("image/heic");
  });
  it("lehnt SVG, HTML, PDF, Videos und leere Dateien ab", () => {
    for (const s of ["<svg xmlns='http://www.w3.org/2000/svg'>", "<html><script>", "%PDF-1.7 .........", "RIFF....WAVEfmt ", "...\u0018ftypisom...."]) expect(photoType(bytes(s))).toBeNull();
    expect(photoType(new Uint8Array())).toBeNull();
  });
});

describe("checkPhotos", () => {
  it("begrenzt Anzahl und Größe", () => {
    expect(checkPhotos([])).toBeNull();
    expect(checkPhotos([{ name: "a.jpg", size: MAX_PHOTO_BYTES }])).toBeNull();
    expect(checkPhotos([{ name: "a.jpg", size: MAX_PHOTO_BYTES + 1 }])).toContain("zu groß");
    expect(checkPhotos(Array(6).fill({ name: "a", size: 1 }))).toContain("Höchstens 5");
  });
});
