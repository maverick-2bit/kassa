-- Migration 0096: Zielrechnungen — Zahlungsziel und Rechnungshinweis je Kunde.
--
-- Beim Kunden: abweichendes Zahlungsziel (leer = Vorgabe des Betriebs) und ein fester Satz, der auf jeder Rechnung
-- steht (z. B. Hinweis auf den Übergang der Steuerschuld). Auf der Rechnung selbst eingefroren, damit ein Nachdruck
-- gleich bleibt, wenn sich Kunde oder Vorgabe später ändern. Alte Rechnungen: NULL = Vorgabe des Betriebs wie bisher.
-- Idempotent.

ALTER TABLE "kunden" ADD COLUMN IF NOT EXISTS "zahlungsziel_tage" integer;
--> statement-breakpoint
ALTER TABLE "kunden" ADD COLUMN IF NOT EXISTS "rechnungshinweis" varchar(500);
--> statement-breakpoint
ALTER TABLE "sammelrechnungen" ADD COLUMN IF NOT EXISTS "zahlungsziel_tage" integer;
--> statement-breakpoint
ALTER TABLE "sammelrechnungen" ADD COLUMN IF NOT EXISTS "rechnungshinweis" varchar(500);
