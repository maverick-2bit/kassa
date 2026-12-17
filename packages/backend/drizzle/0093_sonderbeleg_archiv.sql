-- Migration 0093: Archiv der RKSV-Sonderbelege und automatischer Monatsbeleg.
--
-- sonderbeleg_archiv:               Je Sonderbeleg (Start-, Null-, Monats-, Jahres-, Schlussbeleg) einmal: wo das PDF im
--                                   Ordner der Kasse liegt und wann das Serviceportal es angenommen hat.
-- kassen.letzter_monatsbeleg_monat: Monat (JJJJ-MM), für den der automatische Monatsbeleg erledigt ist — erstellt oder
--                                   schon von Hand vorhanden. Verhindert einen zweiten Beleg, wenn er nachgeholt wurde.
--
-- Idempotent.

CREATE TABLE IF NOT EXISTS "sonderbeleg_archiv" (
  "beleg_id" uuid PRIMARY KEY NOT NULL REFERENCES "belege"("id"),
  "mandant_id" uuid NOT NULL REFERENCES "mandanten"("id"),
  "kasse_id" uuid NOT NULL REFERENCES "kassen"("id"),
  "quelle" varchar(20) DEFAULT 'kassa' NOT NULL,
  "datei_pfad" text,
  "archiviert_am" timestamp with time zone DEFAULT now() NOT NULL,
  "portal_gemeldet_am" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sonderbeleg_archiv_offen_idx" ON "sonderbeleg_archiv" ("portal_gemeldet_am");
--> statement-breakpoint
ALTER TABLE "kassen" ADD COLUMN IF NOT EXISTS "letzter_monatsbeleg_monat" varchar(7);
