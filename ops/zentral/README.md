# Kassa am Zentralserver

Die Kassa läuft auf einem Server im Internet statt auf einer Box im Lokal. Der Kunde braucht nur Geräte mit Browser
(PC, Tablet, Handy) und Internet — kein VPN, keine Hardware vor Ort.

**Stand: Pilot.** Enthalten sind Kasse, Kellner-App und Küchenbildschirm.

| Geht | Geht (noch) nicht |
|---|---|
| Kassieren, Tische, Kellner-App, Küchenbildschirm | Bon- und Küchendrucker (der Server erreicht das Lokal nicht) |
| Digitaler Beleg: Der Gast scannt den QR-Code und bekommt seinen Beleg als Seite | Kartenterminal koppeln — den Betrag am Terminal von Hand eintippen |
| Beleg per E-Mail (mit SMTP) | Signaturkarte im Stick — nur **A-Trust online** |
| Drucken über den Browser | Gäste-Bestellung, SB-Terminal, Abholmonitor, Kundendisplay, Tickets, Einlass |

> **Ohne Internet im Lokal steht die Kassa.** Dann von Hand Belege schreiben und später nacherfassen. Ein Gast, der
> einen Papierbeleg verlangt, muss ihn bekommen — dafür braucht der Betrieb einen Drucker am PC (Browser-Druck).

## Aufbau

```
Internet ── 443 ──► Eingang (Caddy, HTTPS)          ops/zentral/eingang
                      ├─► Kunde „berta"   Apps → Backend → eigene Datenbank
                      └─► Kunde „carla"   Apps → Backend → eigene Datenbank
```

Jeder Kunde hat einen eigenen Stack mit eigener Datenbank, eigenen Schlüsseln und eigener Sicherung. Kein Kunde teilt
etwas mit einem anderen außer dem Eingang und den Programm-Images. Von außen offen sind nur 80 und 443.

## Server vorbereiten

- Linux-Server mit Docker Engine + Compose-Plugin und Git (nicht der Server des Serviceportals — der belegt 80/443).
- Firewall: nur 22, 80 und 443 offen.
- DNS: **ein** Eintrag `*.kassa.example.at` für alle Kunden — er gilt auch für `kasse.berta.kassa.example.at`, solange
  es keinen eigenen Eintrag `berta.kassa.example.at` gibt. Die Zertifikate holt Caddy je Name einzeln.
- Nur **A-Einträge** (IPv4). Über IPv6 sähe Docker alle Besucher mit derselben Adresse — Anmelde-Limit und
  Einrichtungs-Freigabe könnten sie nicht unterscheiden.

```sh
git clone <repo> /srv/kassa && cd /srv/kassa/ops/zentral
sh kunde.sh eingang technik@example.at     # Kontakt für Let's Encrypt
sh kunde.sh bauen                          # Images bauen (einige Minuten)
```

## Kunde anlegen

```sh
sh kunde.sh neu berta berta.kassa.example.at
```

1. **`kunden/berta/.env` sofort an einem zweiten, sicheren Ort ablegen.** Darin steht `MASTER_PASSPHRASE`; ohne sie ist
   jede Sicherung wertlos. (Sobald die Sicherung außer Haus läuft, liegt die Datei dort verschlüsselt mit; dann genügt
   es, die vier `RESTIC_…`-Werte getrennt aufzubewahren.) Dort auch `FON_HERSTELLER_ID`, Sicherungsziel und SMTP eintragen, danach
   `sh kunde.sh start berta`.
2. Einrichtung für die eigene Internet-Adresse öffnen, einrichten, wieder schließen:
   ```sh
   sh kunde.sh einrichtung berta auf          # nimmt die Adresse der SSH-Verbindung, sonst: auf <ip>
   # https://kasse.berta.kassa.example.at/setup  → Signatur: A-Trust online
   sh kunde.sh einrichtung berta zu
   ```
   Solange sie zu ist, kann niemand die neue Kassa für sich einrichten. `sh kunde.sh liste` zeigt, wo sie offen steht.
3. Gleich danach am ersten Gerät **mit E-Mail und Passwort** anmelden: Dieses Gerät ist damit freigegeben.
4. Unter Einstellungen → Kassen & Drucker je Kasse die Belegausgabe auf „digital" stellen und das **KDS einschalten** —
   ohne KDS und ohne Drucker hat „Bonieren" kein Ziel und meldet einen Fehler. PINs haben hier 6 Ziffern.

## Geräte freigeben

Jedes weitere Gerät braucht einmal einen Code: Einstellungen → Geräte → „Freigegebene Geräte" → Name eingeben →
Code erzeugen → am neuen Gerät anmelden und den Code eintippen (10 Minuten gültig, einmal verwendbar). Ein verlorenes
Gerät dort sperren — es ist sofort abgemeldet.

Die Freigabe steht im Browser und geht verloren, wenn ihn jemand leert (CCleaner, „Browserdaten löschen"). Dagegen das
Gerät einmal **sichern**: als Admin anmelden → „Jetzt sichern" im Hinweis über der Kassa oder unter Einstellungen →
Geräte → mit Windows Hello, Face ID oder Fingerabdruck bestätigen. Fragt die Kassa später wieder nach einem Code, reicht
dort „Windows Hello, Face ID oder Fingerabdruck". Das gilt für die Kassa, nicht für die Kellner-App. Der Schlüssel
hängt an der Adresse der Kassa: Bekommt sie eine neue Domain, müssen die Geräte neu gesichert werden.

Küchenbildschirme bekommen ihren Code an der Kachel „KDS Küche/Schank". Wer sich 180 Tage nicht anmeldet oder die
Browserdaten löscht, braucht einen neuen Code.

Kommt niemand mehr hinein (einziges Gerät verloren):

```sh
sh kunde.sh code berta
```

## Aktualisieren

Der Kunde hat keinen Update-Knopf. Der Betreiber aktualisiert, zuerst einen Kunden, dann alle:

```sh
git fetch --tags && git checkout vX.Y.Z
sh kunde.sh bauen
sh kunde.sh update berta        # sichert zuerst die Datenbank
sh kunde.sh update alle         # bricht beim ersten Fehler ab, die übrigen bleiben auf dem alten Stand
```

Startet ein Kunde danach nicht: `sh kunde.sh log berta`, zurück mit `sh kunde.sh zurueck berta`. Das stellt auch die
Datenbank von vor dem Update wieder her. **Nur verwenden, wenn seither nicht kassiert wurde** — sonst fehlen Belege in
der RKSV-Kette.

Alte Images belegen Platz: `docker image ls 'kassa-zentral/*'`, nicht mehr gebrauchte mit `docker image rm` löschen.

## Sichern und wiederherstellen

| Was | Wo |
|---|---|
| Nächtliche Datenbank- und DEP-Sicherung | im Stack des Kunden (wie vor Ort) |
| Außer Haus, verschlüsselt, samt `.env` | restic, je Kunde eigenes `RESTIC_REPOSITORY` in der `.env` — **bei einem anderen Anbieter** ([Details](../DEPLOYMENT.md#6-backup--monitoring-dringend-empfohlen)) |
| Ausfall des Servers melden | [Wächter](../waechter/README.md), ebenfalls bei einem anderen Anbieter |
| Vor jedem Update und auf Wunsch | `kunden/<kunde>/sicherungen/` (`sh kunde.sh sicherung berta`) |

```sh
sh kunde.sh wiederherstellen berta kunden/berta/sicherungen/<datei>.sql.gz
```

Die bisherige Datenbank bleibt dabei als `kassa_alt` erhalten, bis das nächste Mal wiederhergestellt wird.
`kunden/<kunde>/sicherungen/` liegt auf demselben Server und ersetzt die Sicherung außer Haus nicht.

## Was am Eingang gesperrt ist

`eingang/Caddyfile` lässt nur durch, was der Pilot braucht. Gesperrt sind die Wege für Gäste, Terminal, Tickets, Webhooks,
Prüfer-Link, Überwachung und die Drucker-Suche im Netz. Kommt im Programm eine neue öffentliche Route dazu, schlägt
`packages/backend/tests/zentral-eingang.test.ts` fehl, bis sie eingeordnet ist.

Prüft die Finanz einen Betrieb mit dem Prüfer-Link, `/api/pruefung` und `/api/pruefung/*` für diese Zeit aus der Liste
nehmen und den Eingang neu laden (`sh kunde.sh einrichtung berta zu`).

## Tests

```sh
sh ops/zentral/test-kunde.sh          # Skript, ohne Docker
sh ops/zentral/eingang/test.sh        # Eingang mit echtem Caddy
```

Probelauf auf dem eigenen PC: in `eingang/.env` `ACME_EMAIL=probe@example.at` und `KASSA_CADDY_ZUSATZ=local_certs` eintragen, `sh kunde.sh eingang` und Namen unter
`.localhost` verwenden (`sh kunde.sh neu probe probe.localhost`). Der Browser warnt dann vor dem Zertifikat.
