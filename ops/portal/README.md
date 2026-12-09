# Serviceportal betreiben

Das Serviceportal ist die Supportoberfläche für alle Kassa-Boxen: Es zeigt, ob jede Box läuft (Version, Sicherungen,
Speicher, Drucker, Fehler), schickt Alarme per Mail oder Push und kann einer Box eine Grundstruktur (Layout,
Bonierdrucker) schicken. Die Boxen melden sich **von sich aus** (HTTPS, nur ausgehend) — beim Kunden ist kein Port
offen, und das Portal bekommt nie Umsätze, Belege oder Personendaten. Mehr dazu: [`packages/portal/README.md`](../../packages/portal/README.md).

Dieser Ordner enthält alles für den Betrieb auf **einem eigenen Server** (nicht auf einer Kassa-Box):

| Datei | Zweck |
|---|---|
| `docker-compose.yml` | drei Dienste: `db` (PostgreSQL nur fürs Portal), `portal` (Backend), `web` (Caddy: Oberfläche, `/api`, HTTPS) |
| `Caddyfile` | Eingang; wird ins Image `web` gebaut |
| `.env.example` | alle Einstellungen mit Erklärung |
| `erzeuge-env.sh` | legt `.env` mit zufälligen Geheimnissen an, überschreibt nie eine vorhandene |

Die Images entstehen aus `packages/portal/Dockerfile` und `packages/portal-ui/Dockerfile` (Build-Kontext: Repo-Wurzel).

## 1. Was du brauchst

- Einen kleinen **Linux-Server** mit öffentlicher IP, z. B. einen VPS (1 vCPU, 1–2 GB RAM, 20 GB Platte genügen),
  mit **Docker** und dem Compose-Plugin (`docker compose version`).
- Eine **Domain**, z. B. `service.meine-firma.at`, deren DNS-Eintrag (A, ggf. AAAA) auf den Server zeigt.
- Offene Ports **80 und 443** (Let's Encrypt prüft über Port 80; danach läuft alles über 443). Sonst nur SSH.
- Ein **Smartphone mit Authenticator-App** (Google Authenticator, Microsoft Authenticator, 2FAS …).
- Für Alarme: ein **SMTP-Postfach** (das der Kassa geht auch) und/oder einen **ntfy**-Kanal.

## 2. Einrichten

```sh
git clone https://github.com/maverick-2bit/kassa.git
cd kassa/ops/portal
sh erzeuge-env.sh service.meine-firma.at du@meine-firma.at
docker compose up -d --build
```

Der erste Build dauert einige Minuten. Danach:

```sh
docker compose ps                     # alle drei „Up", portal „(healthy)"
docker compose logs -f web            # Caddy holt das Zertifikat — „certificate obtained successfully"
```

Die `.env` danach **sicher aufbewahren** (Passwort-Manager): Geht `PORTAL_MASTER_KEY` verloren, muss jeder Benutzer
seine Authenticator-App neu einrichten.

## 3. Ersten Benutzer anlegen und anmelden

Es gibt keine Selbstregistrierung. Benutzer legst du auf dem Server an:

```sh
docker compose exec portal benutzer anlegen --email du@meine-firma.at
```

Das Passwort wird **einmal** angezeigt. Dann `https://service.meine-firma.at` öffnen, anmelden, den QR-Code mit der
Authenticator-App scannen und mit einem Code bestätigen. Ab dann braucht jede Anmeldung Passwort **und** Code.

| Aufgabe | Befehl |
|---|---|
| weiteren Benutzer anlegen | `docker compose exec portal benutzer anlegen --email …` |
| Passwort vergessen | `docker compose exec portal benutzer passwort-setzen --email …` |
| Handy verloren | `docker compose exec portal benutzer totp-zuruecksetzen --email …` |

## 4. Alarme einrichten

In der `.env` E-Mail (`SMTP_*`, `ALARM_EMAIL_AN`) und/oder Push (`NTFY_URL`, `NTFY_TOPIC`) eintragen, dann
`docker compose up -d`. In der Oberfläche unter **Alarme → Testnachricht senden** prüfen, ob sie ankommt.
Ohne Kanal erscheinen Alarme nur in der Oberfläche.

## 5. Eine Kassa-Box anbinden

1. Im Portal einen **Betrieb** anlegen und darin eine **Box**. Das Token (`kpt_…`) wird **nur einmal** angezeigt —
   die Oberfläche zeigt die beiden fertigen Zeilen zum Kopieren.
2. Auf dem Kassen-PC in die `.env` der Kassa (Windows: `C:\kassa-pos\.env`) eintragen:
   ```
   PORTAL_URL=https://service.meine-firma.at
   PORTAL_TOKEN=kpt_…
   ```
3. Im Kassa-Ordner das Backend neu starten: `docker compose up -d backend`.
4. Nach spätestens einer Minute steht die Box im Portal mit Zustand „ok"; in der Kassa zeigt
   **Einstellungen → System → Serviceportal** die Verbindung.

Das Token ist ein Zugangsschlüssel der Box: nicht in Mails oder Chats. Neues Token in der Box-Ansicht macht das alte
sofort ungültig.

## 6. Aufträge an die Boxen (optional)

Damit das Portal einer Box ein Layout oder Bonierdrucker schicken kann, braucht es ein Schlüsselpaar:

```sh
docker compose run --rm --no-deps portal auftrag-schluessel
```

- `PORTAL_AUFTRAG_SCHLUESSEL=…` (privat) in die `.env` des Portals, dann `docker compose up -d`.
- `PORTAL_AUFTRAEGE_AKTIV=true` und `PORTAL_AUFTRAG_OEFFENTLICH=…` in die `.env` jeder Box, die Aufträge annehmen soll,
  dann dort `docker compose up -d backend`.

Ohne diese Einträge nimmt keine Box einen Auftrag an — das ist der Standard.

## 7. Aktualisieren

```sh
cd kassa && git pull
cd ops/portal && docker compose up -d --build
```

Migrationen der Portal-Datenbank laufen beim Start von selbst. Daten (Volume `portal_db`) und Zertifikate
(`caddy_data`) bleiben erhalten.

## 8. Sichern und Wiederherstellen

Täglich die Datenbank sichern, z. B. per Cron auf dem Server:

```sh
# crontab -e
15 3 * * * cd /pfad/zu/kassa/ops/portal && docker compose exec -T db pg_dump -U portal -Fc portal > /var/backups/portal-$(date +\%F).dump
```

Die Sicherungen gehören zusätzlich **weg vom Server** (anderer Rechner, Speicher-Dienst). Ohne die zugehörige `.env`
(`PORTAL_MASTER_KEY`) sind die Authenticator-Einrichtungen darin nicht nutzbar.

Wiederherstellen auf einem frischen Server: Repo klonen, die gesicherte `.env` nach `ops/portal/` legen, dann

```sh
docker compose up -d db
docker compose exec -T db pg_restore -U portal -d portal --clean --if-exists < portal-JJJJ-MM-TT.dump
docker compose up -d --build
```

## 9. Probelauf auf dem eigenen PC

```sh
cd ops/portal
sh erzeuge-env.sh localhost test@example.invalid
printf 'PORTAL_HTTP_PORT=18080\nPORTAL_HTTPS_PORT=18443\n' >> .env
docker compose up -d --build
docker compose exec portal benutzer anlegen --email test@example.invalid
```

Dann `https://localhost:18443` öffnen. Caddy nimmt für `localhost` ein eigenes Zertifikat, also einmal die
Browser-Warnung bestätigen. Aufräumen: `docker compose down -v` (löscht auch die Probedaten).

## 10. Wenn etwas hakt

| Zeichen | Ursache / Abhilfe |
|---|---|
| `docker compose up` bricht ab: „… fehlt in .env" | `sh erzeuge-env.sh` nicht gelaufen oder `PORTAL_DOMAIN` leer |
| Caddy-Log: Zertifikat schlägt fehl | DNS zeigt noch nicht auf den Server, oder Port 80/443 ist zu (Firewall des Anbieters prüfen) |
| `portal` startet neu, Log „Portal konnte nicht starten" | Meldung im Log nennt die fehlerhafte Einstellung (`docker compose logs portal`) |
| Box bleibt „Noch keine Meldung" | `PORTAL_URL`/`PORTAL_TOKEN` auf der Box prüfen, Backend der Box neu gestartet? Box braucht ausgehend HTTPS (443) |
| Anmeldung: „Code ungültig" | Uhr am Handy prüfen (automatische Zeit), Code nur einmal verwendbar — auf den nächsten warten |
| Konto gesperrt | 5 Fehlversuche → 15 Minuten warten |
