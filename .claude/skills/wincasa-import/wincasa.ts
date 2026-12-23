// Win-CASA-Datenbank von der Kommandozeile prüfen, mit demselben Leser wie der Assistent unter „Datenübernahme“.
//   npx tsx .claude/skills/wincasa-import/wincasa.ts aufbau  WINCASA2020.FDB            nur Tabellen, Spalten, Anzahl (keine Inhalte)
//   npx tsx .claude/skills/wincasa-import/wincasa.ts pruefen WINCASA2020.FDB            was der Assistent erkennt, als Zahlen
//   npx tsx .claude/skills/wincasa-import/wincasa.ts csv     WINCASA2020.FDB ziel.csv   erkannte Mieterliste (enthält Personendaten!)
import { readFileSync, writeFileSync } from "node:fs";
import { databaseBytes, openDatabase, SourceError } from "../../../src/lib/migrate-firebird";

const HELP: Record<SourceError["code"], string> = {
  backup: "Das ist eine Datensicherung. In Win-CASA zurückspielen, dann die Datei WINCASA.FDB verwenden.",
  locked: "Die Sicherung ist mit einem Kennwort geschützt und wird nicht geöffnet. In Win-CASA mit dem Kennwort zurückspielen.",
  zipEmpty: "In der ZIP-Datei steckt keine Datenbank (.FDB).",
  damaged: "Datenbank unvollständig oder beschädigt. Win-CASA überall schließen und die Datei neu kopieren.",
  version: "Diese Firebird-Version wird noch nicht unterstützt.",
  encrypted: "Die Datenbank ist verschlüsselt.",
  unknown: "Das ist keine Firebird-Datenbank.",
};

async function main() {
  const [cmd, file, out] = process.argv.slice(2);
  if (!["aufbau", "pruefen", "csv"].includes(cmd) || !file || (cmd === "csv" && !out)) throw new Error("Aufruf: wincasa.ts aufbau|pruefen|csv <Datei.FDB> [ziel.csv]");
  const db = openDatabase(await databaseBytes(new Blob([readFileSync(file)])));
  if (cmd === "aufbau") return console.log(db.structure);
  const best = db.joined[0];
  if (cmd === "pruefen") {
    console.log(`${db.version}, ${db.tables.length} gefüllte Tabellen, ${db.damaged} unlesbare Stellen`);
    if (!best) return console.log("Keine Mieterliste erkannt. Bitte den Aufbau (Befehl „aufbau“) ansehen und src/lib/migrate-join.ts ergänzen.");
    for (const j of db.joined) console.log(`Erkannt: ${j.name}, ${j.rows.length - 1} Zeilen, Spalten: ${j.rows[0].join(", ")}`);
    return;
  }
  if (!best) throw new Error("Keine Mieterliste erkannt");
  const cell = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  writeFileSync(out, "\ufeff" + best.rows.map((r) => r.map(cell).join(";")).join("\r\n"));
  console.log(`${best.rows.length - 1} Zeilen nach ${out} geschrieben`);
}

main().catch((e) => {
  console.error(e instanceof SourceError ? HELP[e.code] : e instanceof Error ? e.message : e);
  process.exit(1);
});
