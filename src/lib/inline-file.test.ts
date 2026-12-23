import { describe, expect, it } from "vitest";
import { fileResponse } from "./inline-file";
import { previewType } from "./preview-type";

const res = (mime: string, name: string, inline = true) => fileResponse(new Uint8Array([1]), { mime, name, storageKey: "k" }, inline).headers;

describe("Dateien im Browser anzeigen", () => {
  it.each(["text/html", "application/xhtml+xml", "text/html; charset=utf-8", "TEXT/HTML", "application/javascript", "application/octet-stream", "application/vnd.ms-excel", ""])(
    "%s wird nie angezeigt, nur heruntergeladen", (mime) => {
      const h = res(mime, "x.html");
      expect(h.get("content-disposition")).toMatch(/^attachment/);
      expect(h.get("content-security-policy")).toBe("sandbox");
      expect(h.get("x-content-type-options")).toBe("nosniff");
    });

  it("PDF inline ohne sandbox (sonst startet die Anzeige nicht), mit festem Typ", () => {
    const h = res("application/pdf; foo=text/html", "a.pdf");
    expect(h.get("content-type")).toBe("application/pdf");
    expect(h.get("content-disposition")).toMatch(/^inline/);
    expect(h.get("content-security-policy")).toBeNull();
    expect(h.get("x-content-type-options")).toBe("nosniff");
  });

  it("SVG und Text bleiben eingesperrt, XML erscheint als Text", () => {
    expect(res("image/svg+xml", "a.svg").get("content-security-policy")).toBe("sandbox");
    expect(res("application/xml", "rechnung.xml").get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res("text/csv", "a.csv").get("content-security-policy")).toBe("sandbox");
  });

  it("ohne brauchbaren Typ entscheidet die Endung", () => {
    expect(previewType("application/octet-stream", "Scan.PDF")).toEqual({ kind: "pdf", mime: "application/pdf" });
    expect(previewType(null, "bild.jpeg").kind).toBe("image");
    expect(previewType("application/octet-stream", "seite.html").kind).toBeNull();
    expect(previewType("text/html", "tarnung.pdf").kind).toBeNull();
  });

  it("Dateiname: Endung ergänzt, Anführungszeichen entfernt", () => {
    const h = fileResponse(new Uint8Array(), { mime: "application/pdf", name: 'Miet"vertrag ü', storageKey: "k.pdf" }, false).headers;
    expect(h.get("content-disposition")).toBe("attachment; filename=\"Mietvertrag _.pdf\"; filename*=UTF-8''Miet%22vertrag%20%C3%BC.pdf");
  });
});
