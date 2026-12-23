-- Objekte, Gebäude, Einheiten und Mandanten ließen sich nicht löschen, wenn eine Zeile auf mehrere der gelöschten Datensätze
-- zeigt (z. B. Vorgang mit Objekt und Einheit): PostgreSQL leert die Verweise nacheinander und prüft beim zweiten Mal alle
-- übrigen, obwohl deren Ziel im selben Vorgang schon gelöscht ist. Mit der Prüfung am Ende der Transaktion stimmt das Ergebnis.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
    WHERE contype = 'f' AND NOT condeferrable AND connamespace = current_schema()::regnamespace
      AND conrelid IN (SELECT conrelid FROM pg_constraint WHERE contype = 'f' AND confdeltype = 'n' GROUP BY conrelid HAVING count(*) > 1)
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY DEFERRED', c.tbl, c.conname);
  END LOOP;
END $$;
