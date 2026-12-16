-- Migration 0092: Passwort vergessen, Erstpasswort mit Änderungspflicht.
--
-- users.passwort_aendern_pflicht: Das Passwort hat ein Admin vergeben (oder die Kassa erzeugt) — bei der nächsten
--                                 Anmeldung mit E-Mail und Passwort muss der Benutzer ein eigenes setzen.
-- users.passwort_geaendert_am:    Zeitpunkt der letzten Änderung. Anmeldungen, die davor ausgestellt wurden, gelten
--                                 nicht mehr (auth/sitzungs-grenze.ts).
-- passwort_links:                 Einmal-Links aus „Passwort vergessen". Gespeichert wird nur der SHA-256 des
--                                 Schlüssels, der Link selbst steht nur in der Mail.
--
-- Idempotent.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passwort_aendern_pflicht" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passwort_geaendert_am" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "passwort_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "schluessel_hash" varchar(64) NOT NULL,
  "erstellt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "gueltig_bis" timestamp with time zone NOT NULL,
  "verwendet_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "passwort_links_schluessel_idx" ON "passwort_links" ("schluessel_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "passwort_links_user_idx" ON "passwort_links" ("user_id");
