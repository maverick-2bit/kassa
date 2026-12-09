# Kassa Serviceportal (Backend)

Zentrale Stelle für den Betreiber: sieht auf einen Blick, ob die Kassa-Boxen der Kunden laufen, und sammelt ihre
Fehlerberichte. Die Boxen melden **von sich aus** nach außen (HTTPS POST) — es ist kein Port beim Kunden offen.

Das Portal bekommt **nur technischen Zustand** (Erreichbarkeit, Version, Sicherungen, Speicher, Drucker, Fehler), nie
Umsätze, Belege, Kunden-, Artikel- oder Mitarbeiterdaten. Die Grenze ist das Schema `PortalMeldungSchema`
(`packages/shared/src/schemas/portal.ts`): Die Box prüft ihre Meldung vor dem Senden dagegen, das Portal beim Empfang —
Zusatzfelder werden verworfen.

## Einrichten

**Betrieb auf einem Server (empfohlen):** fertiges Docker-Paket mit Datenbank, Oberfläche und HTTPS in
[`ops/portal/`](../../ops/portal/README.md) — `sh erzeuge-env.sh <domain> <e-mail>`, `docker compose up -d --build`.
Benutzer dort mit `docker compose exec portal benutzer anlegen --email …`.

Ohne Docker (Entwicklung):

1. PostgreSQL bereitstellen (eigene Datenbank, **nicht** die einer Kassa-Box).
2. `.env` aus `.env.example` anlegen. Pflicht: `DATABASE_URL`, `PORTAL_JWT_SECRET`, `PORTAL_MASTER_KEY` (je mindestens
   32 zufällige Zeichen, z. B. `openssl rand -base64 48`). Geht `PORTAL_MASTER_KEY` verloren, müssen alle Benutzer ihre
   Authenticator-App neu einrichten (`totp-zuruecksetzen`).
3. Starten: `pnpm --filter @kassa/portal start` (spielt die Migrationen selbst ein). Hinter Caddy/nginx
   `TRUST_PROXY=true` setzen, damit die Begrenzung die echte Client-Adresse sieht.

## Benutzer

Es gibt keine Selbstregistrierung. Benutzer legt man auf der Kommandozeile an:

```
pnpm --filter @kassa/portal benutzer anlegen --email chef@firma.at
pnpm --filter @kassa/portal benutzer passwort-setzen --email chef@firma.at
pnpm --filter @kassa/portal benutzer totp-zuruecksetzen --email chef@firma.at
```

Ohne `--passwort` wird ein zufälliges erzeugt und **einmal** ausgegeben. Die Anmeldung braucht Passwort **und** den Code
einer Authenticator-App (TOTP). Beim ersten Anmelden wird die App eingerichtet (Geheimnis/QR-Code, Bestätigung mit
einem Code). Nach 5 Fehlversuchen ist das Konto 15 Minuten gesperrt. Ein Code gilt nur einmal.

## Eine Box anbinden

1. Im Portal einen **Betrieb** und darin eine **Box** anlegen. Das Token (`kpt_…`) wird **nur einmal** angezeigt; das
   Portal speichert nur dessen SHA-256.
2. In der `.env` der Box eintragen: `PORTAL_URL=https://<portal-adresse>` und `PORTAL_TOKEN=<token>`
   (optional `PORTAL_INTERVALL_SEKUNDEN`). Ohne diese beiden Werte meldet die Box nichts.
3. Nach der ersten Meldung wechselt die Box in der Übersicht von „Noch keine Meldung" auf ihren Zustand.
   Ein neues Token (`POST /api/boxen/:id/token-erneuern`) macht das alte sofort ungültig.

## Status einer Box

`ok` · `warnung` (Sicherung veraltet, Drucker nicht erreichbar, Speicher knapp, Bons nicht zugestellt, Zertifikat läuft
in < 30 Tagen ab …) · `kritisch` (Datenbank, Signatureinheit, Zertifikat abgelaufen, Speicher fast voll) · `offline`
(länger als `PORTAL_OFFLINE_NACH_SEKUNDEN` keine Meldung) · `neu`. Die Regeln stehen in `src/services/bewertung.ts`
(rein, mit Tests).

## Alarme

Das Portal prüft jede Minute (`ALARM_PRUEFUNG_SEKUNDEN`) den Zustand aller Boxen und führt Alarme als Zustände mit
Lebenslauf: erkannt → ausgelöst → behoben. Ein Alarm ist ein Problem je Box, Art und Ziel (z. B. ein bestimmter Drucker).

- **Kritisch** meldet sich sofort, **Warnungen** erst, wenn sie `ALARM_WARNUNG_NACH_MINUTEN` (30) bestehen.
- **Erinnerung** alle `ALARM_ERINNERUNG_STUNDEN` (4) — nur für kritische, nicht quittierte Alarme.
- **Entwarnung**, sobald das Problem `ALARM_BEHOBEN_NACH_SEKUNDEN` (120) nicht mehr gesehen wurde (gegen Flackern).
- **Quittieren** (`POST /alarme/:id/quittieren`) heißt „ich kümmere mich" und stoppt die Erinnerungen.
- Nach einem Neustart wartet das Portal `ALARM_ANLAUF_SEKUNDEN` (180), bis sich die Boxen wieder gemeldet haben.
- Meldungen einer Box im selben Takt werden zu **einer** Nachricht gebündelt. Gelingt kein Kanal, versucht das Portal
  es im nächsten Takt erneut.

Kanäle (mindestens einer nötig, sonst erscheinen Alarme nur in der Oberfläche):

- **E-Mail**: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, Empfänger `ALARM_EMAIL_AN` (Komma-Liste).
  Mails nennen Betrieb und Box beim Namen.
- **Push über ntfy**: `NTFY_URL`, `NTFY_TOPIC`, optional `NTFY_TOKEN`. Push-Nachrichten enthalten **keine Namen**
  (nur `Box …d4Qo — Datenbank nicht erreichbar`), solange `ALARM_PUSH_MIT_NAMEN` nicht `true` ist.
- `PORTAL_OEFFENTLICHE_URL` setzt die Links in den Nachrichten. Ob alles ankommt, prüft in der Oberfläche
  „Testnachricht senden" (`POST /alarme/testnachricht`).

## Aufträge an die Boxen (Betrieb einrichten)

Das Portal kann einer Box eine **Grundstruktur** schicken. Die Box holt Aufträge selbst ab (`GET /api/box/auftraege`,
ausgehend, kein offener Port) und meldet das Ergebnis zurück. Es gibt genau vier Arten:

- **Layout anwenden**: Warengruppen, Artikel, Optionen, Farben und Raster aus einer **Vorlage** (Layout-Export einer
  fertigen Kassa). Es wird nur hinzugefügt und zugeordnet, nie gelöscht; ein zweiter Lauf ändert nichts mehr.
- **Bonierdrucker anlegen**: gleichnamige, schon vorhandene bleiben unverändert.
- **Kassen benennen**: nur Bezeichnungen **vorhandener** Kassen.
- **Netz nach Druckern durchsuchen** (nur lesend): siehe „Netzscan" unten. Braucht auf der Box zusätzlich
  `PORTAL_NETZSCAN_AKTIV=true`.

**Nicht** möglich, und das ist Absicht: Kassen anlegen (eigene Signatureinheit, Startbeleg, FinanzOnline — nur vor Ort),
Löschen, Preise, Benutzer, Zugangsdaten.

Sicherheit — ein übernommenes Portal soll keine Kassen verändern können:

1. Das Portal **signiert** jeden Auftrag (Ed25519). Den privaten Schlüssel (`PORTAL_AUFTRAG_SCHLUESSEL`) hat nur das Portal;
   die Box kennt den öffentlichen (`PORTAL_AUFTRAG_OEFFENTLICH`). Erzeugen: `pnpm --filter @kassa/portal auftrag-schluessel`.
2. Die Box nimmt Aufträge **nur an, wenn sie es eingeschaltet hat** (`PORTAL_AUFTRAEGE_AKTIV=true`, Standard aus).
3. Ein Auftrag gilt für **genau eine Box** (SHA-256 ihres Tokens steckt im signierten Text), läuft nach
   `AUFTRAG_GUELTIG_STUNDEN` (72) ab und wird **höchstens einmal** ausgeführt.
4. Unbekannte Arten lehnt die Box auch mit gültiger Signatur ab. Jede Entscheidung steht im Audit-Log der Box.
5. Zurück ans Portal gehen nur Zahlen und feste Sätze, nie Namen oder Preise. Einzige Ausnahme: das Ergebnis eines
   Netzscans (die gefundenen Geräte im LAN).

Ablauf in der Oberfläche („Einrichtung"): Vorlage hochladen → Auftrag erteilen (Betrieb auf der Box wählen — aus der
letzten Meldung der Box) → Stand beobachten (wartet / abgeholt / ausgeführt / abgelehnt). Zurücknehmen geht nur, solange
keine Box den Auftrag abgeholt hat.

### Netzscan: Drucker-Adressen aus der Ferne finden

Auftragsart `netz-scannen`. Die Box durchsucht ihr LAN und meldet je Gerät, das geantwortet hat: Adresse, offene Ports,
ob es ein Drucker ist, und — falls es auf SNMP antwortet — Modell und Gerätename.

- **Bereiche**: bis zu vier, nur private Netze (10.x, 172.16–31.x, 192.168.x), je Bereich höchstens ein `/24`
  (oder eine einzelne Adresse). Leer lassen = **automatisch**: die `/24`-Netze der Drucker, die die Box schon kennt.
  Die Box prüft die Bereiche selbst noch einmal; im Docker-Betrieb kennt sie ihr eigenes Subnetz nicht, deshalb der
  Umweg über die bekannten Drucker.
- **Erkennung**: TCP-Verbindungsaufbau auf 9100 (RAW/ESC-POS), 515 (LPD), 631 (IPP), 80 und 443 — ohne Daten zu
  senden, es wird also nichts gedruckt. Danach SNMP-GET (`sysDescr`, `sysName`, Community `public`) bei den Geräten,
  die geantwortet haben. Drucker = 9100, 515 oder 631 offen, oder die SNMP-Beschreibung nennt einen Drucker.
- **Freigabe**: nur mit `PORTAL_AUFTRAEGE_AKTIV=true` **und** `PORTAL_NETZSCAN_AKTIV=true` auf der Box (beides Standard
  aus); sonst lehnt die Box ab. Signatur, Bindung an die Box, Ablauf und „höchstens einmal" gelten wie bei allen Aufträgen.
- **Dauer**: ein `/24` braucht wenige Sekunden; es läuft immer nur ein Scan zugleich.
- **Übernehmen**: Bei jedem gefundenen Drucker füllt „Als Bonierdrucker übernehmen" einen normalen Auftrag
  „Bonierdrucker anlegen" mit Adresse und Port vor; nur der Name fehlt noch.

Denselben Scan gibt es vor Ort in der Kassa: Einstellungen → Kassen & Drucker → „Drucker im Netz suchen"
(nur Administratoren, braucht keinen der beiden Schalter).

## API (alles unter `/api`)

| Route | Schutz |
|---|---|
| `GET /health` | offen (ohne Daten) |
| `POST /auth/anmelden`, `/auth/totp/einrichten`, `/auth/totp/bestaetigen`, `GET /ich` | Anmeldung bzw. Einrichtungs-Token |
| `POST /box/meldung`, `GET /box/auftraege`, `POST /box/auftraege/:id/ergebnis` | Box-Token (Bearer) |
| `GET /uebersicht`, `/boxen/:id`; `POST /betriebe`, `PATCH /betriebe/:id`, `POST /betriebe/:id/boxen`, `PATCH /boxen/:id`, `POST /boxen/:id/token-erneuern`, `GET /alarme`, `POST /alarme/:id/quittieren`, `POST /alarme/testnachricht`, `GET/POST /vorlagen`, `DELETE /vorlagen/:id`, `GET /auftrags-ziele`, `GET/POST /auftraege`, `POST /auftraege/:id/zuruecknehmen` | Sitzung |

`tests/route-schutz.test.ts` hält jede Route samt Schutz fest — eine neue Route oder ein verlorener Wächter lässt den Test
anschlagen.

## Tests

```
pnpm --filter @kassa/portal test               # schnell, ohne Datenbank
pnpm --filter @kassa/portal test:integration   # echtes PostgreSQL (TEST_DATABASE_URL, Rolle mit CREATEDB)
```
