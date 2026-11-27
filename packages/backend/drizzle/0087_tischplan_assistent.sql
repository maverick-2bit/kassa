-- Migration 0087: Tischplan-Assistent.
--
-- 1. Art eines Tischplan-Elements. Bisher war jedes Element ein Tisch. Der Assistent legt zusätzlich
--    Bühne und Bar als Orientierung auf den Plan; sie dürfen in keiner Tischliste, keiner Reservierung
--    und keinem QR-Etikett auftauchen. Bestand: alle vorhandenen Elemente sind Tische (Default).
-- 2. Logo des Betriebs (für den gedruckten Tischplan) — eigene Tabelle, damit das Bild nicht bei jedem
--    Lesen des Mandanten mitgeladen wird. Höchstens eine Zeile je Mandant.
-- Idempotent.

ALTER TABLE "tischplan_elemente" ADD COLUMN IF NOT EXISTS "art" varchar(20) DEFAULT 'tisch' NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mandant_logo" (
  "mandant_id"  uuid PRIMARY KEY NOT NULL REFERENCES "mandanten"("id") ON DELETE CASCADE,
  "daten"       text NOT NULL,
  "verhaeltnis" real NOT NULL,
  "updated_at"  timestamp with time zone DEFAULT now() NOT NULL
);
