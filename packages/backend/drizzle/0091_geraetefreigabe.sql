-- Migration 0091: Gerätefreigabe — nur für Installationen im Internet (GERAETE_FREIGABE=true, ops/zentral).
--
-- app_geraete:    freigegebene Geräte eines Betriebs. Ohne Eintrag (oder mit widerrufen_at) nimmt der Server dort
--                 keine Anmeldung und keinen PIN an. art: 'app' = Kasse/Kellner-App, 'kds' = Küchenbildschirm.
-- geraete_codes:  6-stellige Einrichtungs-Codes, kurz gültig und einmal verwendbar (nur der HMAC wird gespeichert).
--
-- Vor Ort (Standard: aus) bleiben beide Tabellen leer.
-- Idempotent.

CREATE TABLE IF NOT EXISTS "app_geraete" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "mandant_id" uuid NOT NULL REFERENCES "mandanten"("id"),
  "name" varchar(60) NOT NULL,
  "art" varchar(10) NOT NULL DEFAULT 'app',
  "erstellt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "zuletzt_aktiv_at" timestamp with time zone,
  "widerrufen_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_geraete_mandant_idx" ON "app_geraete" ("mandant_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "geraete_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "mandant_id" uuid NOT NULL REFERENCES "mandanten"("id"),
  "name" varchar(60) NOT NULL,
  "art" varchar(10) NOT NULL DEFAULT 'app',
  "code_hash" varchar(64) NOT NULL,
  "gueltig_bis" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "geraete_codes_hash_uq" ON "geraete_codes" ("code_hash");
