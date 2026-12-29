-- Migration 0100: Aufdruck der A4-Geschäftsbriefe ergänzen — zweites Bild (Siegel, Mitgliedschaften) unter der Anschrift,
-- Name der Bank in der Fußzeile und ein eigener Name im Briefkopf (der Firmenname selbst ist RKSV-seitig fixiert).
-- Offene Posten merken sich verschickte Mahnungen: [{"datum": "2027-02-01", "stufe": 1}].
-- Kunden: ab welcher Nummer weitergezählt wird (leer = nach der höchsten).
-- Idempotent.

ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "rechnung_siegel" text;
--> statement-breakpoint
ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "rechnung_bankname" varchar(100);
--> statement-breakpoint
ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "rechnung_briefkopfname" varchar(120);
--> statement-breakpoint
ALTER TABLE "offene_posten" ADD COLUMN IF NOT EXISTS "mahnungen" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "mandanten" ADD COLUMN IF NOT EXISTS "kundennummer_naechste" integer;
