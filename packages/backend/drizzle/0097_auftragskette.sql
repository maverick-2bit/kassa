-- Migration 0097: Auftragskette — Kundenaufträge, Nettopreise, Jahresnummern, Rechnungslayout.
--
-- Bestehende Betriebe ändern sich nicht: Preise bleiben brutto, Nummern laufend, das Layout ohne Logo und Texte.
-- lieferscheine.lager_gebucht = false für alle alten Lieferscheine (sie haben nie abgebucht, ein Storno bucht dort
-- also auch nichts zurück). Idempotent.

ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "auftrag_netto_preise" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "belegnummern_format" varchar(10) DEFAULT 'laufend' NOT NULL;
--> statement-breakpoint
ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "rechnung_logo" text;
--> statement-breakpoint
ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "rechnung_einleitung" varchar(500);
--> statement-breakpoint
ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "rechnung_schlusstext" varchar(1000);
--> statement-breakpoint
ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "rechnung_fusszeile" varchar(1000);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kundenauftraege" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "mandant_id" uuid NOT NULL REFERENCES "mandanten"("id"),
  "kasse_id" uuid NOT NULL REFERENCES "kassen"("id"),
  "angebot_id" uuid REFERENCES "angebote"("id"),
  "nummer" integer NOT NULL,
  "datum" timestamp with time zone DEFAULT now() NOT NULL,
  "status" varchar(20) DEFAULT 'offen' NOT NULL,
  "notiz" text,
  "positionen" jsonb NOT NULL,
  "gesamtbetrag_cent" integer NOT NULL,
  "kunde_id" uuid REFERENCES "kunden"("id") ON DELETE SET NULL,
  "kunde_snapshot" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "kundenauftraege_mandant_nummer_idx" ON "kundenauftraege" ("mandant_id", "nummer");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kundenauftraege_status_idx" ON "kundenauftraege" ("mandant_id", "status");
--> statement-breakpoint
ALTER TABLE "lieferscheine" ADD COLUMN IF NOT EXISTS "auftrag_id" uuid REFERENCES "kundenauftraege"("id");
--> statement-breakpoint
ALTER TABLE "lieferscheine" ADD COLUMN IF NOT EXISTS "lager_gebucht" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lieferscheine_auftrag_idx" ON "lieferscheine" ("auftrag_id");
--> statement-breakpoint
ALTER TABLE "wartungsvertrag_positionen" ADD COLUMN IF NOT EXISTS "einzelpreis_netto_cent" integer;
--> statement-breakpoint
ALTER TABLE "wartungsvertrag_positionen" ADD COLUMN IF NOT EXISTS "rabatt_prozent" double precision;
--> statement-breakpoint
ALTER TABLE "wartungsvertrag_positionen" ADD COLUMN IF NOT EXISTS "einheit" varchar(20);
--> statement-breakpoint
ALTER TABLE "wartungsvertrag_positionen" ADD COLUMN IF NOT EXISTS "zusatz" varchar(500);
