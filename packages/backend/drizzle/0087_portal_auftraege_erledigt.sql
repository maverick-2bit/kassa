-- Migration 0087: Aufträge vom Serviceportal — was diese Box schon ausgeführt (oder abgelehnt) hat.
--
-- Jeder Auftrag läuft höchstens EINMAL, auch wenn das Portal ihn erneut ausliefert; die Rückmeldung an das Portal
-- lässt sich wiederholen, falls sie es nicht erreicht hat (gemeldet_am bleibt dann leer).
-- Idempotent.

CREATE TABLE IF NOT EXISTS "portal_auftraege_erledigt" (
  "auftrag_id"      uuid PRIMARY KEY NOT NULL,
  "art"             varchar(40) NOT NULL,
  "mandant_id"      uuid,
  "status"          varchar(20) NOT NULL,
  "zusammenfassung" varchar(500) NOT NULL,
  "zeilen"          jsonb DEFAULT '[]'::jsonb NOT NULL,
  "erledigt_am"     timestamp with time zone DEFAULT now() NOT NULL,
  "gemeldet_am"     timestamp with time zone
);
