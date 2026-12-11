#!/bin/sh
# =============================================================================
# Kassa am Zentralserver: Kunden anlegen, aktualisieren, sichern.
#
#   sh kunde.sh eingang <e-mail>                 gemeinsamen HTTPS-Eingang starten (einmal je Server)
#   sh kunde.sh bauen                            Images aus diesem Stand des Programms bauen
#   sh kunde.sh neu <kunde> <domain>             Kunde anlegen und starten, z. B.  neu berta berta.kassa.example.at
#   sh kunde.sh einrichtung <kunde> auf [ip]     Ersteinrichtung für EINE Internet-Adresse öffnen …
#   sh kunde.sh einrichtung <kunde> zu           … und wieder schließen
#   sh kunde.sh liste                            alle Kunden mit Version und Adresse
#   sh kunde.sh start|stop|status|log <kunde>
#   sh kunde.sh code <kunde>                     Notweg: Code zur Gerätefreigabe erzeugen
#   sh kunde.sh sicherung <kunde>                Datenbank jetzt sichern
#   sh kunde.sh update <kunde>|alle              zuerst sichern, dann auf den gebauten Stand bringen
#   sh kunde.sh zurueck <kunde>                  letztes Update zurücknehmen (Version UND Datenbank)
#   sh kunde.sh wiederherstellen <kunde> <datei> Datenbank aus einer Sicherung einspielen
#
# Daten je Kunde: kunden/<kunde>/.env (Geheimnisse!) und kunden/<kunde>/sicherungen/. Anleitung: README.md
# =============================================================================
set -eu

ORDNER=$(cd "$(dirname "$0")" && pwd)
WURZEL=$(cd "$ORDNER/../.." && pwd)
KUNDEN="$ORDNER/kunden"
ADRESSEN="$KUNDEN/adressen"
DIENSTE="backend frontend kellner kds"

fehler() { echo "FEHLER: $*" >&2; exit 1; }
sage()   { echo "── $*"; }

# 32 Zufallsbytes als 64 Hex-Zeichen — nur [0-9a-f], passt unverändert in URL und .env
zufall() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

pruefe_name() {
  # Der Name wird Teil von Projekt-, Ordner- und Netznamen
  printf '%s' "$1" | grep -Eq '^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$' ||
    fehler "Kundenname '$1': nur a-z, 0-9 und Bindestrich, höchstens 30 Zeichen."
  [ "$1" != adressen ] && [ "$1" != alle ] || fehler "Der Name '$1' ist vergeben."
}

kunde_da() {
  [ -n "${1:-}" ] || fehler "Welcher Kunde? (sh kunde.sh liste)"
  pruefe_name "$1"
  [ -f "$KUNDEN/$1/.env" ] || fehler "Kunde '$1' gibt es nicht (sh kunde.sh liste)."
}

wert() { sed -n "s/^$2=//p" "$KUNDEN/$1/.env" | head -n 1 | tr -d '\r'; }

# Einen Wert in der .env ersetzen — über eine Zwischendatei, damit ein Abbruch nie eine halbe .env hinterlässt
setze() {
  ( umask 077; sed "s|^$2=.*|$2=$3|" "$KUNDEN/$1/.env" > "$KUNDEN/$1/.env.neu" )
  mv "$KUNDEN/$1/.env.neu" "$KUNDEN/$1/.env"
}

dc() {
  kunde=$1; shift
  docker compose -p "kassa-$kunde" --env-file "$KUNDEN/$kunde/.env" -f "$ORDNER/docker-compose.yml" "$@"
}

dc_eingang() { docker compose -f "$ORDNER/eingang/docker-compose.yml" "$@"; }

# Version dieses Programmstands: Nummer + Commit, damit zwei Stände nie denselben Image-Namen bekommen
programm_version() {
  nummer=$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$WURZEL/packages/backend/package.json" | head -n 1)
  [ -n "$nummer" ] || fehler "Versionsnummer nicht gefunden (packages/backend/package.json)."
  commit=$(git -C "$WURZEL" rev-parse --short=10 HEAD 2>/dev/null) || fehler "Kein Git-Stand in $WURZEL."
  [ -z "$(git -C "$WURZEL" status --porcelain --untracked-files=no)" ] || commit="$commit-geaendert"
  echo "$nummer-$commit"
}

gebaut() {
  for dienst in $DIENSTE backup; do
    docker image inspect "kassa-zentral/$dienst:$1" >/dev/null 2>&1 || return 1
  done
}

bestaetige() {
  printf '%s\nZum Bestätigen den Kundennamen eingeben (%s): ' "$2" "$1"
  read -r antwort || antwort=
  [ "$antwort" = "$1" ] || fehler "Abgebrochen — nichts geändert."
}

# ── Eingang ──────────────────────────────────────────────────────────────────

schreibe_adressen() {
  kunde=$1 einrichtung=$2 domain=$(wert "$1" KUNDE_DOMAIN)
  mkdir -p "$ADRESSEN"
  {
    echo "# Von kunde.sh geschrieben — nicht von Hand ändern"
    for app in kasse kellner kds; do
      printf '%s.%s {\n\timport gesperrt\n\timport %s\n\timport app kassa-%s-%s\n}\n' \
        "$app" "$domain" "$einrichtung" "$kunde" "$app"
    done
  } > "$ADRESSEN/$kunde.caddy.neu"
  mv "$ADRESSEN/$kunde.caddy.neu" "$ADRESSEN/$kunde.caddy"
}

pruefe_eingang() {
  [ -n "$(dc_eingang ps -q --status running caddy 2>/dev/null)" ] ||
    fehler "Der Eingang läuft nicht — zuerst: sh kunde.sh eingang <e-mail>"
}

lade_eingang() {
  pruefe_eingang
  # Ungültiges lehnt Caddy ab und läuft mit dem alten Stand weiter
  dc_eingang exec -T caddy sh -c 'caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile'
}

eingang() {
  mkdir -p "$ADRESSEN"
  datei="$ORDNER/eingang/.env"
  if [ -n "${1:-}" ]; then
    # Caddy startet ohne gültige Adresse nicht
    printf '%s' "$1" | grep -Eq '^[^@[:space:]]+@[^@[:space:]]+$' || fehler "'$1' ist keine E-Mail-Adresse."
    printf 'ACME_EMAIL=%s\n' "$1" > "$datei"
  elif [ ! -f "$datei" ]; then
    fehler "E-Mail für Let's Encrypt fehlt: sh kunde.sh eingang <e-mail>"
  fi
  dc_eingang up -d --wait --wait-timeout 60 || fehler "Der Eingang startet nicht: docker logs kassa-eingang-caddy-1"
}

# ── Images ───────────────────────────────────────────────────────────────────

bauen() {
  version=$(programm_version)
  case "$version" in *-geaendert) sage "Achtung: Der Programmordner hat Änderungen, die in keinem Commit stehen." ;; esac
  for dienst in $DIENSTE; do
    sage "Baue $dienst $version"
    docker build -f "$WURZEL/packages/$dienst/Dockerfile" -t "kassa-zentral/$dienst:$version" "$WURZEL"
  done
  docker build -t "kassa-zentral/backup:$version" "$WURZEL/ops/backup"
  sage "Fertig: $version. Kunden aktualisieren: sh kunde.sh update <kunde>"
}

# ── Kunden ───────────────────────────────────────────────────────────────────

starte() {
  dc "$1" up -d
  # Nur auf die App-Dienste warten: „backup" gilt ohne Ziel erst nach einer Stunde als gesund
  # shellcheck disable=SC2086
  dc "$1" up -d --wait --wait-timeout 300 $DIENSTE
}

neu() {
  kunde=${1:-} domain=${2:-}
  [ -n "$kunde" ] && [ -n "$domain" ] || fehler "Aufruf: sh kunde.sh neu <kunde> <domain>"
  pruefe_name "$kunde"
  printf '%s' "$domain" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' ||
    fehler "Domain '$domain': nur der Name in Kleinbuchstaben, z. B. berta.kassa.example.at (ohne https://)."
  [ ! -e "$KUNDEN/$kunde" ] || fehler "Kunde '$kunde' gibt es schon."
  if grep -lqx "KUNDE_DOMAIN=$domain" "$KUNDEN"/*/.env 2>/dev/null; then fehler "Die Domain '$domain' hat schon ein anderer Kunde."; fi
  version=$(programm_version)
  gebaut "$version" || fehler "Für $version gibt es noch keine Images — zuerst: sh kunde.sh bauen"
  pruefe_eingang
  # Alte Daten unter demselben Namen passten nicht zu neuen Geheimnissen (Postgres nähme das neue Passwort nicht)
  if docker volume inspect "kassa-${kunde}_postgres_data" >/dev/null 2>&1; then
    fehler "Es gibt noch eine Datenbank von '$kunde' (Volume kassa-${kunde}_postgres_data) — anderen Namen wählen."
  fi

  mkdir -p "$KUNDEN/$kunde"
  chmod 700 "$KUNDEN/$kunde"
  (
    umask 077
    sed -e "s|^KUNDE=.*|KUNDE=$kunde|" \
        -e "s|^KUNDE_DOMAIN=.*|KUNDE_DOMAIN=$domain|" \
        -e "s|^KASSA_VERSION=.*|KASSA_VERSION=$version|" \
        -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(zufall)|" \
        -e "s|^MASTER_PASSPHRASE=.*|MASTER_PASSPHRASE=$(zufall)|" \
        -e "s|^JWT_SECRET=.*|JWT_SECRET=$(zufall)|" \
        -e "s|^RESTIC_PASSWORD=.*|RESTIC_PASSWORD=$(zufall)|" \
        "$ORDNER/kunde.env.vorlage" > "$KUNDEN/$kunde/.env"
  )
  starte "$kunde"
  schreibe_adressen "$kunde" einrichtung_zu
  lade_eingang
  sage "Angelegt: https://kasse.$domain"
  echo "Wichtig: $KUNDEN/$kunde/.env jetzt an einem zweiten, sicheren Ort aufbewahren — ohne sie ist jede Sicherung wertlos."
  echo "Weiter:  sh kunde.sh einrichtung $kunde auf   (danach https://kasse.$domain/setup öffnen)"
}

einrichtung() {
  kunde_da "${1:-}"
  case "${2:-}" in
    auf)
      ip=${3:-}
      # Ohne Angabe: die Adresse, von der aus gerade per SSH gearbeitet wird
      [ -n "$ip" ] || ip=$(printf '%s' "${SSH_CLIENT:-}" | cut -d ' ' -f 1)
      [ -n "$ip" ] || fehler "Für welche Internet-Adresse? sh kunde.sh einrichtung $1 auf <ip>"
      printf '%s' "$ip" | grep -Eq '^([0-9]{1,3}(\.[0-9]{1,3}){3}|[0-9A-Fa-f:]*:[0-9A-Fa-f:]*)$' || fehler "'$ip' ist keine einzelne IP-Adresse."
      schreibe_adressen "$1" "einrichtung_auf $ip"
      lade_eingang
      sage "Einrichtung offen für $ip: https://kasse.$(wert "$1" KUNDE_DOMAIN)/setup"
      echo "Danach schließen: sh kunde.sh einrichtung $1 zu"
      ;;
    zu)
      schreibe_adressen "$1" einrichtung_zu
      lade_eingang
      sage "Einrichtung geschlossen."
      ;;
    *) fehler "Aufruf: sh kunde.sh einrichtung <kunde> auf [ip] | zu" ;;
  esac
}

alle_kunden() {
  for datei in "$KUNDEN"/*/.env; do
    [ -f "$datei" ] && basename "$(dirname "$datei")"
  done
  return 0
}

liste() {
  for kunde in $(alle_kunden); do
    offen=
    if grep -q 'import einrichtung_auf' "$ADRESSEN/$kunde.caddy" 2>/dev/null; then offen='  EINRICHTUNG OFFEN'; fi
    printf '%-30s %-24s https://kasse.%s%s\n' "$kunde" "$(wert "$kunde" KASSA_VERSION)" "$(wert "$kunde" KUNDE_DOMAIN)" "$offen"
  done
}

# ── Sicherung ────────────────────────────────────────────────────────────────

# Schreibt den Pfad der fertigen Sicherung nach $SICHERUNG
sicherung() {
  ablage="$KUNDEN/$1/sicherungen"
  ( umask 077; mkdir -p "$ablage" )
  SICHERUNG="$ablage/$(date +%Y-%m-%d_%H%M%S)_$(wert "$1" KASSA_VERSION).sql.gz"
  roh="$SICHERUNG.roh"
  # Erst in eine Datei, dann packen: In einer Pipe ginge ein Fehler von pg_dump unter
  if ! ( umask 077; dc "$1" exec -T postgres pg_dump --no-password -U kassa -d kassa > "$roh" ) ||
     ! tail -n 20 "$roh" | grep -q 'PostgreSQL database dump complete'; then
    rm -f "$roh"
    fehler "Sicherung von '$1' fehlgeschlagen."
  fi
  ( umask 077; gzip -c "$roh" > "$SICHERUNG" )
  rm -f "$roh"
  sage "Gesichert: $SICHERUNG"
}

# In eine zweite Datenbank einspielen — die laufende bleibt dabei unberührt
fuelle_neue_db() {
  dc "$1" exec -T postgres psql -q -v ON_ERROR_STOP=1 -U kassa -d postgres     -c 'DROP DATABASE IF EXISTS kassa_neu' -c 'CREATE DATABASE kassa_neu OWNER kassa' </dev/null &&
  gzip -dc "$2" | dc "$1" exec -T postgres psql -q -v ON_ERROR_STOP=1 --single-transaction -U kassa -d kassa_neu >/dev/null
}

tausche_db() {
  dc "$1" exec -T postgres psql -q -v ON_ERROR_STOP=1 -U kassa -d postgres     -c 'DROP DATABASE IF EXISTS kassa_alt'     -c 'BEGIN; ALTER DATABASE kassa RENAME TO kassa_alt; ALTER DATABASE kassa_neu RENAME TO kassa; COMMIT' </dev/null
}

spiele_ein() {
  gzip -t "$2" || fehler "Die Sicherung $2 ist beschädigt."
  dc "$1" up -d --wait --wait-timeout 60 postgres
  if ! fuelle_neue_db "$1" "$2"; then
    fehler "Einspielen fehlgeschlagen — die bisherige Datenbank ist unverändert und läuft weiter."
  fi
  dc "$1" stop backend
  if ! tausche_db "$1"; then
    dc "$1" start backend
    fehler "Der Tausch der Datenbank ist fehlgeschlagen — die bisherige läuft wieder."
  fi
}

wiederherstellen() {
  kunde_da "${1:-}"
  [ -f "${2:-}" ] || fehler "Aufruf: sh kunde.sh wiederherstellen <kunde> <datei.sql.gz>"
  bestaetige "$1" "Die Datenbank von '$1' wird durch $2 ersetzt. Belege, die danach entstanden sind, fehlen dann."
  quelle=$2
  sicherung "$1"
  spiele_ein "$1" "$quelle"
  starte "$1"
  sage "Wiederhergestellt. Der Stand davor liegt in $SICHERUNG und in der Datenbank kassa_alt."
}

# ── Update ───────────────────────────────────────────────────────────────────

update_einen() {
  alt=$(wert "$1" KASSA_VERSION)
  if [ "$alt" = "$2" ]; then sage "$1: schon auf $2"; return 0; fi
  sage "$1: $alt → $2"
  sicherung "$1"
  ( umask 077; printf 'VERSION=%s\nSICHERUNG=%s\n' "$alt" "$SICHERUNG" > "$KUNDEN/$1/letztes-update" )
  setze "$1" KASSA_VERSION "$2"
  starte "$1" || fehler "$1: Der neue Stand startet nicht. Log: sh kunde.sh log $1 — zurück: sh kunde.sh zurueck $1"
}

update() {
  version=$(programm_version)
  gebaut "$version" || fehler "Für $version gibt es noch keine Images — zuerst: sh kunde.sh bauen"
  if [ "${1:-}" = alle ]; then
    # Beim ersten Fehler ist Schluss: Die übrigen Kunden bleiben auf dem alten, laufenden Stand
    for kunde in $(alle_kunden); do update_einen "$kunde" "$version"; done
  else
    kunde_da "${1:-}"
    update_einen "$1" "$version"
  fi
  sage "Fertig."
}

zurueck() {
  kunde_da "${1:-}"
  merk="$KUNDEN/$1/letztes-update"
  [ -f "$merk" ] || fehler "Für '$1' ist kein Update gemerkt."
  alt=$(sed -n 's/^VERSION=//p' "$merk"); datei=$(sed -n 's/^SICHERUNG=//p' "$merk")
  gebaut "$alt" || fehler "Die Images für $alt gibt es nicht mehr."
  [ -f "$datei" ] || fehler "Die Sicherung $datei gibt es nicht mehr."
  bestaetige "$1" "'$1' geht zurück auf $alt mit der Datenbank von vor dem Update ($datei).
ACHTUNG: Belege, die seit dem Update entstanden sind, fehlen dann — nur verwenden, wenn seither nicht kassiert wurde."
  sicherung "$1"
  spiele_ein "$1" "$datei"
  setze "$1" KASSA_VERSION "$alt"
  starte "$1"
  mv "$merk" "$merk.zurueckgenommen"
  sage "Zurück auf $alt."
}

# ── Aufruf ───────────────────────────────────────────────────────────────────

befehl=${1:-hilfe}
[ $# -eq 0 ] || shift
case "$befehl" in
  eingang)          eingang "$@" ;;
  bauen)            bauen ;;
  neu)              neu "$@" ;;
  einrichtung)      einrichtung "$@" ;;
  liste)            liste ;;
  start)            kunde_da "${1:-}"; starte "$1" ;;
  stop)             kunde_da "${1:-}"; dc "$1" stop ;;
  status)           kunde_da "${1:-}"; dc "$1" ps ;;
  log)              kunde_da "${1:-}"; dc "$1" logs --tail 200 backend ;;
  code)             kunde_da "${1:-}"; kunde=$1; shift; dc "$kunde" exec -T backend node dist/cli/geraete-code.js "$@" ;;
  sicherung)        kunde_da "${1:-}"; sicherung "$1" ;;
  wiederherstellen) wiederherstellen "$@" ;;
  update)           update "$@" ;;
  zurueck)          zurueck "$@" ;;
  *)                sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'; [ "$befehl" = hilfe ] || exit 1 ;;
esac
