#!/bin/sh
# =============================================================================
# Verhaltenstest für kunde.sh — ohne Docker: eine Attrappe im PATH schreibt die Aufrufe mit.
#
#   sh ops/zentral/test-kunde.sh        (Exit-Code 0 = alles bestanden)
# =============================================================================
set -u

HIER=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

ANZAHL=0 FEHL=0
pruefe() {
  text=$1; shift; ANZAHL=$((ANZAHL + 1))
  if "$@"; then echo "  [ok]   $text"; else echo "  [FAIL] $text"; FEHL=$((FEHL + 1)); fi
}
nicht() { ! "$@"; }

# Kleines Repo mit kunde.sh, eigenem Commit (programm_version braucht Git) und Docker-Attrappe
REPO="$TMP/repo"; BIN="$TMP/bin"; export LOG="$TMP/log" ZUSTAND="$TMP/zustand"
mkdir -p "$REPO/ops" "$REPO/packages/backend" "$BIN" "$ZUSTAND"
cp -R "$HIER" "$REPO/ops/zentral"; rm -rf "$REPO/ops/zentral/kunden"
printf '{\n  "name": "x",\n  "version": "9.9.9"\n}\n' > "$REPO/packages/backend/package.json"
printf 'ops/zentral/kunden/\n.env\n' > "$REPO/.gitignore"
g() { git -C "$REPO" -c user.name=t -c user.email=t@t -c commit.gpgsign=false -c core.autocrlf=false "$@" >/dev/null 2>&1; }
g init; g add -A; g commit -m eins

cat > "$BIN/docker" <<'EOF'
#!/bin/sh
echo "$*" >> "$LOG"
case "$*" in
  "image inspect "*)  [ -f "$ZUSTAND/gebaut" ] && grep -qx "${3#*:}" "$ZUSTAND/gebaut" ;;
  "volume inspect "*) [ -f "$ZUSTAND/volume" ] ;;
  "build "*)          echo "$*" | sed -n 's/.*-t [^:]*:\([^ ]*\).*/\1/p' >> "$ZUSTAND/gebaut" ;;
  *"ps -q --status running caddy"*) [ -f "$ZUSTAND/eingang_aus" ] || echo abc ;;
  *pg_dump*)          [ ! -f "$ZUSTAND/dump_kaputt" ] || { echo halb; exit 1; }; echo "-- PostgreSQL database dump complete" ;;
  *"RENAME TO"*)      [ ! -f "$ZUSTAND/tausch_kaputt" ] ;;
  *"psql"*"kassa_neu"*) cat >/dev/null; [ ! -f "$ZUSTAND/einspielen_kaputt" ] ;;
  *"--wait-timeout 300"*) [ ! -f "$ZUSTAND/start_kaputt" ] ;;
esac
EOF
chmod +x "$BIN/docker"
PATH="$BIN:$PATH"; export PATH; unset SSH_CLIENT

Z="$REPO/ops/zentral"; K="$Z/kunden"
k()    { : > "$LOG"; AUS=$(sh "$Z/kunde.sh" "$@" 2>&1 </dev/null); }
k_ja() { ja=$1; shift; : > "$LOG"; AUS=$(printf '%s\n' "$ja" | sh "$Z/kunde.sh" "$@" 2>&1); }
aus()  { printf '%s' "$AUS" | grep -q -- "$1"; }
log()  { grep -q -- "$1" "$LOG"; }
env_wert() { sed -n "s/^$2=//p" "$K/$1/.env"; }

echo; echo "Anlegen"
pruefe "ohne Images abgelehnt" nicht k neu berta berta.kassa.example.at
pruefe "… und nichts angelegt" test ! -e "$K/berta"
pruefe "bauen" k bauen
V1=$(tail -n 1 "$ZUSTAND/gebaut")
pruefe "Version trägt Nummer und Commit" test "${V1#9.9.9-}" != "$V1"
pruefe "Großbuchstaben im Namen abgelehnt" nicht k neu Berta berta.kassa.example.at
pruefe "Pfad im Namen abgelehnt" nicht k neu ../x berta.kassa.example.at
pruefe "reservierter Name abgelehnt" nicht k neu alle berta.kassa.example.at
pruefe "https:// in der Domain abgelehnt" nicht k neu berta https://berta.example.at
touch "$ZUSTAND/eingang_aus"
pruefe "ohne laufenden Eingang abgelehnt" nicht k neu berta berta.kassa.example.at
pruefe "… und nichts angelegt" test ! -e "$K/berta"
rm "$ZUSTAND/eingang_aus"
pruefe "Eingang ohne gültige E-Mail abgelehnt" nicht k eingang chef
pruefe "Eingang" k eingang chef@example.at
pruefe "neu" k neu berta berta.kassa.example.at
pruefe "eigener Projektname" log "-p kassa-berta "
pruefe "wartet nicht auf backup" nicht log "--wait-timeout 300.*backup"
for s in POSTGRES_PASSWORD MASTER_PASSPHRASE JWT_SECRET RESTIC_PASSWORD; do
  w=$(env_wert berta $s); pruefe "$s gefüllt (64 Zeichen)" test ${#w} -eq 64
done
pruefe "Geheimnisse sind verschieden" test "$(env_wert berta JWT_SECRET)" != "$(env_wert berta MASTER_PASSPHRASE)"
pruefe "Geheimnisse stehen nicht in der Ausgabe" nicht aus "$(env_wert berta MASTER_PASSPHRASE)"
pruefe "Adresse: Kasse" grep -q '^kasse.berta.kassa.example.at {' "$K/adressen/berta.caddy"
pruefe "Adresse: eigenes Ziel je Kunde" grep -q 'import app kassa-berta-kds' "$K/adressen/berta.caddy"
pruefe "Einrichtung zuerst geschlossen" nicht grep -q einrichtung_auf "$K/adressen/berta.caddy"
pruefe "zweimal derselbe Name abgelehnt" nicht k neu berta b2.kassa.example.at
pruefe "zweimal dieselbe Domain abgelehnt" nicht k neu b2 berta.kassa.example.at
touch "$ZUSTAND/volume"
pruefe "alte Datenbank unter dem Namen → abgelehnt" nicht k neu carla carla.kassa.example.at
rm "$ZUSTAND/volume"
pruefe "zweiter Kunde" k neu carla carla.kassa.example.at
pruefe "eigene Geheimnisse je Kunde" test "$(env_wert berta JWT_SECRET)" != "$(env_wert carla JWT_SECRET)"
pruefe "Kundendaten sind für Git unsichtbar" test -z "$(git -C "$REPO" status --porcelain)"

echo; echo "Einrichtung"
pruefe "ohne Adresse abgelehnt" nicht k einrichtung berta auf
pruefe "Adressbereich abgelehnt" nicht k einrichtung berta auf 0.0.0.0/0
pruefe "öffnen" k einrichtung berta auf 203.0.113.7
pruefe "nur für diese Adresse" grep -q 'import einrichtung_auf 203.0.113.7' "$K/adressen/berta.caddy"
k liste
pruefe "Liste warnt vor offener Einrichtung" aus 'berta.*EINRICHTUNG OFFEN'
pruefe "anderer Kunde bleibt zu" grep -q einrichtung_zu "$K/adressen/carla.caddy"
SSH_CLIENT='198.51.100.9 5000 22'; export SSH_CLIENT
k einrichtung berta auf; unset SSH_CLIENT
pruefe "Adresse aus der SSH-Verbindung" grep -q 'einrichtung_auf 198.51.100.9' "$K/adressen/berta.caddy"
pruefe "schließen" k einrichtung berta zu
pruefe "… wirklich zu" nicht grep -q einrichtung_auf "$K/adressen/berta.caddy"

echo; echo "Update"
echo x > "$REPO/neu.txt"; g add -A; g commit -m zwei
pruefe "ohne neue Images abgelehnt" nicht k update alle
k bauen; V2=$(tail -n 1 "$ZUSTAND/gebaut")
pruefe "neuer Stand, neuer Name" test "$V1" != "$V2"
touch "$ZUSTAND/dump_kaputt"
pruefe "keine Sicherung → kein Update" nicht k update berta
pruefe "… Version unverändert" test "$(env_wert berta KASSA_VERSION)" = "$V1"
pruefe "… keine halbe Sicherung" test -z "$(ls "$K/berta/sicherungen")"
rm "$ZUSTAND/dump_kaputt"
geheim=$(env_wert berta MASTER_PASSPHRASE)
pruefe "Update eines Kunden" k update berta
pruefe "… neue Version" test "$(env_wert berta KASSA_VERSION)" = "$V2"
pruefe "… Geheimnisse unverändert" test "$(env_wert berta MASTER_PASSPHRASE)" = "$geheim"
pruefe "… Sicherung liegt vor" test -s "$(sed -n 's/^SICHERUNG=//p' "$K/berta/letztes-update")"
pruefe "… anderer Kunde unberührt" test "$(env_wert carla KASSA_VERSION)" = "$V1"
echo y > "$REPO/neu.txt"; g add -A; g commit -m drei; k bauen
touch "$ZUSTAND/start_kaputt"
pruefe "startet der erste nicht, bricht „alle“ ab" nicht k update alle
pruefe "… der zweite bleibt auf dem alten Stand" test "$(env_wert carla KASSA_VERSION)" = "$V1"
pruefe "… nennt den Rückweg" aus 'zurueck berta'
rm "$ZUSTAND/start_kaputt"

echo; echo "Rückweg"
pruefe "falsche Bestätigung → nichts passiert" nicht k_ja carla zurueck berta
pruefe "… kein Docker-Aufruf an die Datenbank" nicht log psql
pruefe "zurück" k_ja berta zurueck berta
pruefe "… alte Version" test "$(env_wert berta KASSA_VERSION)" = "$V2"
pruefe "… Datenbank getauscht" log 'RENAME TO kassa_alt'
pruefe "ohne Update kein Rückweg" nicht k_ja carla zurueck carla
s=$(ls "$K"/berta/sicherungen/*.gz | head -n 1)
touch "$ZUSTAND/einspielen_kaputt"
pruefe "Einspielen scheitert" nicht k_ja berta wiederherstellen berta "$s"
pruefe "… Datenbank bleibt die alte" nicht log 'RENAME TO kassa_alt'
pruefe "… Backend wird gar nicht erst angehalten" nicht log 'stop backend'
rm "$ZUSTAND/einspielen_kaputt"
touch "$ZUSTAND/tausch_kaputt"
pruefe "Tausch scheitert" nicht k_ja berta wiederherstellen berta "$s"
pruefe "… Backend läuft wieder" log 'start backend'
rm "$ZUSTAND/tausch_kaputt"
pruefe "Wiederherstellen" k_ja berta wiederherstellen berta "$s"

echo; echo "$ANZAHL geprüft, $FEHL fehlgeschlagen"
[ "$FEHL" -eq 0 ]
