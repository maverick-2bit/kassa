# Kassa Serviceportal (Oberfläche)

Die Oberfläche zum [Portal-Backend](../portal/README.md): Anmeldung mit Authenticator-App, Flottenübersicht, Betriebe und
Boxen verwalten, Box-Detail mit Gründen, letzter Meldung und Fehlerberichten.

## Entwickeln

1. Portal-Backend und PostgreSQL starten (siehe README des Backends), einen Benutzer anlegen.
2. `pnpm --filter @kassa/portal-ui dev` → http://localhost:5190. Vite leitet `/api` an `http://127.0.0.1:3100` weiter
   (anderes Backend: Umgebungsvariable `PORTAL_API`).
3. Beim ersten Anmelden richtet der Benutzer seine Authenticator-App ein (QR-Code).

## Betrieb

`pnpm --filter @kassa/portal-ui build` erzeugt `dist/` (statische Dateien). Im Betrieb liefert der Reverse-Proxy (Caddy)
`dist/` und leitet `/api` an das Backend weiter — **dieselbe Adresse, kein CORS**. Diese Adresse trägt man in den Boxen
als `PORTAL_URL` ein; die Oberfläche zeigt sie beim Anlegen einer Box fertig an.
Fertiges Paket (Caddy mit HTTPS, Image aus `packages/portal-ui/Dockerfile`): [`ops/portal/`](../../ops/portal/README.md).

## Aufbau

- `src/lib/` — reine Logik mit Tests: Zeitangaben (`zeit.ts`), Filter/Sortierung (`filter.ts`), API-Client mit
  Fehlerbehandlung (`api.ts`), Anleitung zum Token (`token.ts`), Alarmzähler und -stand (`alarme.ts`), Vorlagen/Aufträge und Netzscan-Ergebnis (`auftraege.ts`)
- `src/lib/sitzung.ts` — die Sitzung liegt im `sessionStorage` (endet mit dem Tab; kein „dauerhaft angemeldet")
- `src/pages/` — Anmeldung (mit Einrichtung der Authenticator-App), Übersicht, Box-Detail, Alarme (offene Alarme quittieren, Kanal-Status, Testnachricht), Einrichtung (Vorlagen hochladen, Aufträge an Boxen erteilen und verfolgen, Drucker im Netz einer Box suchen und als Bonierdrucker übernehmen)
- Der Zugangs-Token einer Box wird **nur einmal** angezeigt (Portal speichert nur den Hash)
