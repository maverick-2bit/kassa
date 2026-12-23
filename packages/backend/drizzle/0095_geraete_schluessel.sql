-- Migration 0095: Geräte-Schlüssel (Windows Hello, Face ID, Fingerabdruck) — nur mit GERAETE_FREIGABE=true.
--
-- Die Freigabe eines Geräts steht im Browserspeicher. Räumt den jemand leer (Aufräumprogramm, „Browserdaten löschen"),
-- weist sich das Gerät mit diesem Schlüssel wieder aus, statt einen neuen Einrichtungs-Code zu brauchen.
-- Gespeichert ist nur der ÖFFENTLICHE Schlüssel; der private verlässt das Gerät bzw. dessen Schlüsselbund nie.
-- Je freigegebenem Gerät einer: neu einrichten ersetzt den alten.
-- Idempotent.

CREATE TABLE IF NOT EXISTS "geraete_schluessel" (
  "geraet_id" uuid PRIMARY KEY NOT NULL REFERENCES "app_geraete"("id") ON DELETE CASCADE,
  "mandant_id" uuid NOT NULL REFERENCES "mandanten"("id"),
  "credential_id" text NOT NULL,
  "public_key" text NOT NULL,
  "zaehler" bigint NOT NULL DEFAULT 0,
  "erstellt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "zuletzt_benutzt_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "geraete_schluessel_credential_uq" ON "geraete_schluessel" ("credential_id");
