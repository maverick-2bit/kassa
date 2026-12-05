-- Migration 0090: Netzscan per Portal-Auftrag — die gefundenen Geräte zum erledigten Auftrag merken.
--
-- Der Auftrag „netz-scannen" meldet als einziger mehr als Zahlen zurück: die Geräte im LAN (Adresse, offene Ports,
-- SNMP-Modell). Sie werden hier gespeichert, damit die Box die Rückmeldung wiederholen kann, falls das Portal sie
-- nicht erreicht hat — der Scan selbst läuft (wie jeder Auftrag) höchstens einmal.
-- Idempotent.

ALTER TABLE "portal_auftraege_erledigt" ADD COLUMN IF NOT EXISTS "geraete" jsonb;
