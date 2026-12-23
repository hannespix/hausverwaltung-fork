# Aufbau von HaVeWa

Kurzer Überblick für alle, die mitentwickeln. Wo etwas steht, wie eine Anfrage läuft, welche Regeln gelten.

## Schichten

```
Browser ── Seite (Server Component) ──────────────┐
   │                                              ├─ src/server/*  Abfragen + Abläufe ── Prisma ── PostgreSQL
   └── Formular ── Server Action (src/server/actions) ┘        │
KI / Skripte ── /api/v1 (REST), /api/mcp (MCP) ────────────────┤
                                                               └─ src/lib/*  reine Fachlogik, ohne Datenbank, mit Tests
Zeitgesteuert ── src/instrumentation.ts startet Postabruf, Bank, Briefe, Mails, Berichte, Texterkennung
Dateien ── src/lib/storage.ts (Ordner storage/)
```

- **Fachlogik** (Umlage, Fristen, Vergleiche, Texterkennung aus Notizen) liegt in `src/lib` und kennt keine Datenbank. Dort gehören Tests hin.
- **Abfragen und Abläufe** in `src/server` holen Daten und rufen die Fachlogik auf. Oberfläche und API benutzen dieselben Funktionen.
- **Server Actions** prüfen Rolle und Mandant, ändern, protokollieren (`audit`) und laden neu.
- **Seiten** liegen unter `src/app/[locale]/(admin)` (Verwaltung) und `portal` (Mieter, Eigentümer).

## Regeln

1. Jede Verwalterseite prüft die Rolle selbst. Das Layout allein reicht nicht.
2. Jede Abfrage enthält `tenantId`. Kennungen aus Formularen werden gegen den Mandanten geprüft, bevor sie gespeichert werden.
3. Texte stehen in `messages/{de,en,pt-BR}.json` mit gleichen Schlüsseln, ein Test prüft das.
4. Schemaänderung = Migration in `prisma/migrations`. Bestehende Daten müssen erhalten bleiben.
5. KI ist immer ein Zusatz. Ohne KI-Zugang arbeiten alle Funktionen mit festen Regeln weiter, Vorschläge bestätigt immer ein Mensch.

## Datenmodell in Kürze

Mandant → Objekt → Gebäude → Einheit → Mietvertrag → Mieter. Am Vertrag hängen Sollstellungen und Zahlungen, am Objekt Kosten,
Zähler, Versicherungen und WEG-Daten. Der **Vorgang** (`Ticket`) verbindet alles, was im Alltag passiert: Post, Dokumente,
Angebote, Terminabstimmung, Handwerker, Verlauf.

## Abläufe und wo sie stehen

| Aufgabe | Seite | Fachlogik |
|---|---|---|
| Übernahme aus Win-CASA | `/import` | `lib/firebird`, `lib/migrate-firebird`, `lib/migrate-join` |
| Telefonat, Besprechung, Mail → Vorgang mit Aufgaben | `/capture` | `lib/capture`, `server/intake` |
| Schaden: Vorschlag, Handwerker, Angebotsvergleich | `/tickets/[id]` | `lib/damage` |
| Rechnungen und Auffälligkeiten prüfen | `/checks` | `lib/invoice-check`, `lib/anomalies` |
| Termin mit Handwerker, Mieter, Eigentümer finden | `/polls`, öffentlich `/termin/[token]` | `lib/poll`, `lib/poll-token` |
| Neuvermietung: Exposé, Bewerbungen | `/leasing/[unitId]` | `lib/applicants` |
| Mieterwechsel | `/tenant-changes` | vorhandener Ablauf |
| Bericht an Eigentümer | `/owner-reports` | `server/owner-report` |
| Portfolio: Rendite, Leerstand, Kosten, Risiken | `/portfolio` | `lib/portfolio` |
| Instandhaltung vorausschauend | `/maintenance-plan` | `lib/maintenance-plan` |
| Objektkontrolle mit Mängeln → Vorgänge | `/inspections` | `server/actions/inspections` |
| Verträge auslesen (Fristen, Mieten, Index) | `/contracts` | `lib/contract-reader` |
| Energie: Verbrauch, Einsparung | `/energy` | `lib/energy` |
| Gesetzesänderungen je Objekt | `/laws` | `lib/law-changes` |

Dieselben Auswertungen gibt es für KI-Agenten: REST unter `/api/v1/insights`, MCP als Werkzeuge (Liste in `src/server/api-insights.ts`).

## Prüfen

```bash
npx tsc --noEmit
```

```bash
npm test
```

Mit Datenbank (eigene Test-Datenbank, legt einen Mandanten an und löscht ihn wieder):

```bash
HAVEWA_DB_TEST=1 npx vitest run src/server/scenario.db.test.ts src/server/processes.db.test.ts
```
