---
name: wincasa-import
description: Bestand aus Win-CASA (Firebird-Datenbank WINCASA.FDB / WINCASA2020.FDB) nach HaVeWa übernehmen, prüfen oder die Erkennung für eine echte Datenbank erweitern. Verwenden bei Fragen zu Win-CASA, .FDB-Dateien, der Seite „Datenübernahme“ oder wenn Objekte, Mieter oder Mieten nach dem Import fehlen oder falsch zugeordnet sind.
---

# Win-CASA nach HaVeWa übernehmen

## Grenzen, die immer gelten

- **Nur mit einer Kopie arbeiten.** Win-CASA auf allen Rechnern schließen, die Datei kopieren, die Kopie verwenden. Das Original wird nie geändert.
- **Kennwörter von Sicherungen nicht umgehen.** Geschützte Sicherungen spielt der Inhaber in Win-CASA mit seinem Kennwort zurück, danach gibt es die offene `.FDB`.
- **Echte Mieterdaten bleiben auf dem Rechner.** Nicht in den Chat, nicht in Tests, nicht ins Repository. Zum Anpassen der Erkennung reicht der Aufbau ohne Inhalte.
- Vor dem Import in einen gefüllten Mandanten eine Sicherung der HaVeWa-Datenbank anlegen.

## Ablauf

1. **Datei erkennen.** `WINCASA2020.FDB` (Firebird 4) oder `WINCASA.FDB` (bis 2018, Firebird 2.5), im Datenordner von Win-CASA, bei Mehrplatz auf dem Server.
2. **Prüfen**, ohne etwas zu schreiben:
   ```bash
   npx tsx .claude/skills/wincasa-import/wincasa.ts pruefen WINCASA2020.FDB
   ```
   Zeigt Zeilen und erkannte Spalten. Passt die Zahl der Mieter ungefähr zu Win-CASA? Wenn nicht, zuerst Schritt 5.
3. **Übernehmen** in der Oberfläche unter „Datenübernahme“: Datei auswählen, Zuordnung ansehen, Vorschau prüfen, importieren. Die Datei wird im Browser gelesen, zum Server geht nur die erkannte Liste.
4. **Abgleichen.** Objekte, Einheiten, laufende Verträge und die Summe der Kaltmieten mit Win-CASA vergleichen, dazu fünf Mieter von Hand. Abweichungen nennen, nicht stillschweigend korrigieren.
5. **Erkennung erweitern**, falls Spalten fehlen:
   ```bash
   npx tsx .claude/skills/wincasa-import/wincasa.ts aufbau WINCASA2020.FDB
   ```
   Gibt nur Tabellen, Spalten und Zeilenzahlen aus. Denselben Text liefert der Knopf „Aufbau speichern“ in der Oberfläche. Danach `src/lib/migrate-join.ts` ergänzen (Wörter für Spalten, Verknüpfungen) und einen Test mit erfundenen Daten in `src/lib/migrate-join.test.ts` hinzufügen.

## Werkzeuge

| Zweck | Werkzeug |
|---|---|
| Datenbank lesen | `src/lib/firebird.ts` (Dateiformat), `src/lib/migrate-firebird.ts` (Datei, ZIP, Fehlermeldungen) |
| Tabellen verknüpfen, Spalten erkennen | `src/lib/migrate-join.ts` |
| Kommandozeile | `wincasa.ts` in diesem Ordner: `aufbau`, `pruefen`, `csv` (enthält Personendaten) |
| Bestand nach dem Import lesen und ändern | MCP-Server `/api/mcp` oder REST `/api/v1`, Token unter Einstellungen → KI & API |
| Auffälligkeiten nach dem Import | MCP-Werkzeuge `anomalies`, `portfolio_analysis`, `energy_report` |

## Stand

Geprüft mit nachgebauten Datenbanken. Der Tabellenaufbau von Win-CASA ist nicht veröffentlicht; beim ersten echten Bestand die Schritte 2 und 4 besonders genau nehmen. Buchungen, Abrechnungen und Dokumente werden nicht übernommen.
