import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Der Rollenschutz im (admin)-Layout reicht nicht: Next rendert Seite und Layout nebeneinander und schickt
// die Daten der Seite trotz Weiterleitung mit. Darum prüft jede Seite selbst, bevor sie etwas lädt.
const admin = path.join(__dirname, "[locale]", "(admin)");
const pages = readdirSync(admin, { recursive: true }).map(String).filter((f) => path.basename(f) === "page.tsx");
const GUARD = /await require(Staff|Writer|Role|SuperAdmin)\(/;

describe("Rollenschutz der Verwalter-App", () => {
  it("findet die Seiten", () => expect(pages.length).toBeGreaterThan(30));

  it.each(["layout.tsx", ...pages])("%s prüft die Rolle, bevor Daten geladen werden", (file) => {
    const src = readFileSync(path.join(admin, file), "utf8");
    const body = src.slice(src.indexOf("export default async function"));
    expect(body).not.toMatch(/await requireUser\(/);
    // davor nur params/searchParams auspacken
    const before = body.slice(0, body.search(GUARD));
    expect(body).toMatch(GUARD);
    expect([...before.matchAll(/await\s+([\w.]+)/g)].map((m) => m[1]).filter((n) => n !== "params" && n !== "searchParams")).toEqual([]);
    expect(before).not.toContain("prisma.");
  });

  it("Seiten laden nichts in generateMetadata (liefe ohne Schutz)", () => {
    expect(pages.filter((f) => /generateMetadata/.test(readFileSync(path.join(admin, f), "utf8")))).toEqual([]);
  });
});
