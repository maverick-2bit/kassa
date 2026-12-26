#!/bin/sh
# =============================================================================
# Kommt die mitgesicherte Konfiguration (.env) unverändert aus der Sicherung zurück?
#
#   sh ops/backup/test-backup-konfig.sh        (braucht Docker; Exit-Code 0 = alles bestanden)
#
# Baut das echte Image und sichert in ein Repository auf einem Wegwerf-Volume. Verglichen wird, was docker compose
# aus der ursprünglichen und aus der wiederhergestellten .env liest — nicht der Text, sondern die Werte.
# =============================================================================
set -eu
QUELLE=$(cd "$(dirname "$0")" && pwd)
PROJEKT="kassa-konfigtest-$$"
ARBEIT=$(mktemp -d)
cd "$ARBEIT"
aufraeumen() { cd "$ARBEIT" && docker compose -p "$PROJEKT" down -v --rmi local >/dev/null 2>&1 || true; cd /; rm -rf "$ARBEIT"; }
trap aufraeumen EXIT
ok()     { echo "  ✓ $*"; }
fehler() { echo "  ✗ $*"; docker compose -p "$PROJEKT" logs --tail 40 backup 2>/dev/null || true; exit 1; }

cp "$QUELLE/Dockerfile" "$QUELLE/restic-backup.sh" "$QUELLE/restic-healthcheck.sh" .
cat > docker-compose.yml <<'YML'
services:
  backup:
    build: .
    entrypoint: ["/bin/sh", "/restic-backup.sh"]
    env_file: .env
    environment:
      RESTIC_REPOSITORY: /repo
      RESTIC_PASSWORD: repo-passwort
      AWS_SECRET_ACCESS_KEY: gehoert-nicht-hinein
    volumes: ["repo:/repo", "status:/status", "daten:/data/db-backups", "daten:/data/dep-backups"]
volumes: { repo: {}, status: {}, daten: {} }
YML
# Alles, woran eine .env zerbrechen kann — in jeder Schreibweise, die docker compose kennt
cat > .env <<'ENV'
MASTER_PASSPHRASE=0123456789abcdef-einfach
POSTGRES_PASSWORD='mit $dollar ${KLAMMER} #raute und "anführung"'
SMTP_PASS="it's a \"test\" \$HOME \\ ende"
SMTP_FROM=Gasthaus Zur Post <kassa@example.at>
UMLAUT=Käsespätzle Übergröße
LEER=
GLEICH=a=b==
BACKUP_STUNDE=4
ENV
export MSYS_NO_PATHCONV=1

echo "[1/5] Sicherung läuft"
docker compose -p "$PROJEKT" up -d --build >/dev/null 2>&1 || fehler "Container startet nicht"
i=0
until docker compose -p "$PROJEKT" exec -T backup test -f /status/last-check 2>/dev/null; do
  i=$((i + 1)); [ "$i" -lt 45 ] || fehler "Der erste Lauf wurde nicht fertig"; sleep 1
done
docker compose -p "$PROJEKT" exec -T backup sh -c 'test -f /status/last-success && test -f /status/konfig-success && test ! -f /status/check-failed' || fehler "Marker fehlen"
ok "Daten, Konfiguration und Prüfung vermerkt"

echo "[2/5] Die Konfiguration kommt mit denselben Werten zurück"
werte() { docker compose -p "$PROJEKT" run --rm --no-deps -T --entrypoint env backup | grep -E '^(MASTER_PASSPHRASE|POSTGRES_PASSWORD|SMTP_PASS|SMTP_FROM|UMLAUT|LEER|GLEICH|BACKUP_STUNDE)=' | sort; }
werte > vorher.txt 2>/dev/null
[ "$(wc -l < vorher.txt)" -eq 8 ] || fehler "Ausgangswerte unvollständig"
docker compose -p "$PROJEKT" exec -T backup restic dump --tag konfig latest /kassa.env > zurueck.env 2>/dev/null
mv .env original.env; cp zurueck.env .env
werte > nachher.txt 2>/dev/null
cmp -s vorher.txt nachher.txt || { diff vorher.txt nachher.txt || true; fehler "Werte unterscheiden sich"; }
ok "alle 8 Werte gleich (Anführungszeichen, \$, #, Umlaute, leer)"

echo "[3/5] Nichts Fremdes darin"
if grep -E '^(PATH|HOME|HOSTNAME|AWS_[A-Z_]*)=' zurueck.env; then fehler "Container-Variablen in der Konfiguration"; fi
ok "nur die eigenen Werte"

echo "[4/5] „latest\" mit --tag kassa zeigt auf die Daten"
docker compose -p "$PROJEKT" exec -T backup restic ls --tag kassa latest 2>/dev/null | grep -q '^/data/db-backups' || fehler "falscher Stand"
ok "Daten und Konfiguration getrennt abrufbar"

echo "[5/5] Beschädigtes Ziel fällt bei der Prüfung auf"
docker compose -p "$PROJEKT" exec -T backup sh -c 'f=$(find /repo/data -type f | head -n 1); chmod u+w "$f"; : > "$f"; rm -f /status/last-check'
docker compose -p "$PROJEKT" restart backup >/dev/null 2>&1
i=0
until docker compose -p "$PROJEKT" exec -T backup test -f /status/check-failed 2>/dev/null; do
  i=$((i + 1)); [ "$i" -lt 45 ] || fehler "Der Schaden blieb unbemerkt"; sleep 1
done
ok "gemeldet"
echo; echo "ALLE PRÜFUNGEN BESTANDEN ✓"
