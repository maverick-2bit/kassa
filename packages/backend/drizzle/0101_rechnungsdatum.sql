-- Migration 0101: Nachträglich geänderte Rechnungsdaten bleiben nachvollziehbar:
-- [{"am": "2027-01-03T09:12:00.000Z", "von": "Name", "alt": "2027-01-03", "neu": "2026-12-31"}]. Idempotent.

ALTER TABLE "sammelrechnungen" ADD COLUMN IF NOT EXISTS "datum_aenderungen" jsonb DEFAULT '[]'::jsonb NOT NULL;
