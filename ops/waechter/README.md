# Wächter: meldet, wenn Portal oder Kassa-Server ausfallen

Das Serviceportal überwacht die Kassen. Fällt aber das Rechenzentrum aus, in dem das Portal steht, schlägt niemand mehr
Alarm (so geschehen von 24. bis 27.12.2026). Der Wächter läuft deshalb bei einem **anderen Anbieter** (Cloudflare Worker, der
kostenlose Tarif reicht), prüft jede Minute und schickt eine Push-Nachricht aufs Handy.

| Nachricht | Wann |
|---|---|
| „… ist ausgefallen" | drei Fehlversuche in Folge (rund drei Minuten) |
| „… ist immer noch weg" | alle vier Stunden |
| „… ist wieder da" | beim ersten Erfolg |
| „Wächter läuft" | montags um 8 Uhr UTC. **Bleibt sie aus, steht der Wächter selbst.** |

## Einrichten

1. **Handy:** App [ntfy](https://ntfy.sh) installieren und ein Thema mit langem, zufälligem Namen abonnieren, z. B.
   `kassa-` und 24 zufällige Zeichen. Wer den Namen kennt, liest mit und kann Nachrichten schicken — wie ein Passwort
   behandeln. In den Nachrichten stehen nur die Namen aus `ZIELE`, keine Adressen.
2. Anmelden: `npx wrangler login`. In `wrangler.toml` steht das Konto (`account_id`); für ein anderes Konto anpassen.
   Der kostenlose Tarif erlaubt fünf Zeitpläne je Konto, der Wächter braucht einen.
3. Nur in einem neuen Konto: Speicher für den letzten Stand anlegen (`npx wrangler kv namespace create kassa-waechter-stand`)
   und die ausgegebene `id` in `wrangler.toml` eintragen.
4. Geheimnisse setzen (der Befehl fragt nach dem Wert) und starten:
   ```sh
   npx wrangler secret put NTFY_TOPIC
   npx wrangler secret put ZIELE
   npx wrangler deploy
   ```
   `ZIELE` ist eine Zeile:
   `[{"name":"Serviceportal","url":"https://service.example.at/api/health"},{"name":"Kassa-Server","url":"https://kasse.kunde.example.at/api/health"}]`
5. **Probe:** In `ZIELE` ein weiteres Ziel „Probealarm" mit einer Adresse eintragen, die es nicht gibt. Nach rund drei
   Minuten muss das Handy läuten (beim allerersten Start erst nach bis zu 15 Minuten: Cloudflare braucht so lange, bis
   der Zeitplan anläuft). Danach das Ziel wieder herausnehmen.

**Neue Kassa überwachen:** `ZIELE` mit dem zusätzlichen Eintrag neu setzen. Es geht nur, was aus dem Internet erreichbar
ist; Kassen beim Kunden vor Ort überwacht das Serviceportal.

Tests: `node --test`
