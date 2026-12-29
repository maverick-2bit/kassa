-- Migration 0099: Lagerbuchungen und Wareneingänge.
--
-- 1. wareneingaenge: Lieferung eines Lieferanten samt seiner Rechnung (Nummer, Betrag, Zahlung). Die Positionen liegen
--    als Momentaufnahme in jsonb, damit sie auch nach Änderungen am Artikelstamm lesbar bleiben.
-- 2. lagerbuchungen: Schwund, Bruch, Eigenverbrauch, Korrekturen, Inventurdifferenzen und Zugänge mit dem Einkaufswert
--    zum Zeitpunkt der Buchung. Verkäufe stehen hier nicht, sie sind über Belege und Lieferscheine nachvollziehbar.
-- 3. Seriennummern wissen, mit welchem Wareneingang sie kamen und mit welcher Buchung sie ausgeschieden sind.
-- 4. Inventuren halten beim Abschluss den Einkaufspreis fest (Warenwert zum Stichtag).
-- Idempotent.

CREATE TABLE IF NOT EXISTS "wareneingaenge" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "mandant_id" uuid NOT NULL REFERENCES "mandanten"("id"),
  "nummer" varchar(20) NOT NULL,
  "lieferant_id" uuid NOT NULL REFERENCES "lieferanten"("id"),
  "datum" date NOT NULL,
  "rechnungsnummer" varchar(60),
  "rechnungsdatum" date,
  "rechnungsbetrag_cent" integer,
  "faellig_am" date,
  "bezahlt_am" date,
  "notiz" text,
  "positionen" jsonb NOT NULL,
  "warenwert_cent" integer DEFAULT 0 NOT NULL,
  "benutzer" varchar(120) DEFAULT '' NOT NULL,
  "storniert_am" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wareneingaenge_nummer_idx" ON "wareneingaenge" ("mandant_id", "nummer");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wareneingaenge_datum_idx" ON "wareneingaenge" ("mandant_id", "datum");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wareneingaenge_lieferant_idx" ON "wareneingaenge" ("lieferant_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lagerbuchungen" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "mandant_id" uuid NOT NULL REFERENCES "mandanten"("id"),
  "artikel_id" uuid REFERENCES "artikel"("id") ON DELETE SET NULL,
  "bezeichnung" varchar(200) NOT NULL,
  "art" varchar(20) NOT NULL,
  "datum" date NOT NULL,
  "menge" integer NOT NULL,
  "bestand_nachher" integer,
  "einkaufspreis_cent" integer,
  "mwst_satz" varchar(20) NOT NULL,
  "grund" varchar(300),
  "seriennummern" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "benutzer" varchar(120) DEFAULT '' NOT NULL,
  "wareneingang_id" uuid REFERENCES "wareneingaenge"("id"),
  "inventur_id" uuid REFERENCES "inventuren"("id"),
  "storniert_am" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lagerbuchungen_datum_idx" ON "lagerbuchungen" ("mandant_id", "datum");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lagerbuchungen_artikel_idx" ON "lagerbuchungen" ("artikel_id");
--> statement-breakpoint
ALTER TABLE "seriennummern" ADD COLUMN IF NOT EXISTS "wareneingang_id" uuid REFERENCES "wareneingaenge"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "seriennummern" ADD COLUMN IF NOT EXISTS "lagerbuchung_id" uuid REFERENCES "lagerbuchungen"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "seriennummern_wareneingang_idx" ON "seriennummern" ("wareneingang_id");
--> statement-breakpoint
ALTER TABLE "inventur_positionen" ADD COLUMN IF NOT EXISTS "einkaufspreis_cent" integer;
