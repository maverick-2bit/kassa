-- Migration 0098: Rechnungen korrigieren und Zahlungseingänge mit Datum.
--
-- 1. Nach dem Storno einer Rechnung sind ihre Lieferscheine wieder offen und lassen sich korrigieren. Die stornierte
--    Rechnung und ihre Stornorechnung müssen trotzdem zeigen, was tatsächlich verrechnet war. Vor der ersten Änderung
--    wird der Inhalt deshalb hier abgelegt; NULL = Lieferscheine unverändert, sie gelten wie bisher.
-- 2. Offene Posten merken sich jede Zahlung mit dem Tag des Eingangs: [{"datum": "2027-01-15", "betragCent": 12000}].
--    Früher erfasste Zahlungen haben kein Datum, sie stehen weiter nur in bezahlt_cent.
-- Idempotent.

ALTER TABLE "sammelrechnungen" ADD COLUMN IF NOT EXISTS "lieferscheine_snapshot" jsonb;
--> statement-breakpoint
ALTER TABLE "offene_posten" ADD COLUMN IF NOT EXISTS "zahlungen" jsonb DEFAULT '[]'::jsonb NOT NULL;
