#!/usr/bin/env bash
#
# Kassa POS — Setup / Update für macOS und Linux (Raspberry Pi / Debian / Ubuntu)
#
# EIN Skript für beide Plattformen (Pendant zu ops/install.ps1 für Windows):
#   1. erkennt das Betriebssystem (macOS / Linux)
#   2. installiert bei Bedarf Docker (Docker Desktop per Homebrew bzw. get.docker.com)
#   3. lädt den aktuellen Quellcode von GitHub (baut die Container nativ für die
#      jeweilige Architektur — Apple Silicon/Intel bzw. Raspberry Pi arm64)
#   4. erzeugt beim ERSTEN Lauf die .env mit sicheren Zufalls-Secrets
#   5. baut + startet alle Container (docker compose up -d --build)
#   6. wartet auf den Gesundheitscheck und zeigt die Geräte-URL-Tabelle
#
# Erneut ausführen = UPDATE (Code neu laden + Container neu bauen; .env, Datenbank
# und alle Belege bleiben erhalten).
#
# Nutzung:
#   curl -fsSL https://raw.githubusercontent.com/maverick-2bit/kassa/master/ops/install.sh | bash
#   # oder aus einem Checkout:  bash ops/install.sh
#
# Optionale Umgebungsvariablen:
#   KASSA_DIR=~/kassa        Zielverzeichnis (Default: $HOME/kassa)
#   KASSA_BRANCH=master      Git-Branch (Default: master)
#   KASSA_OHNE_DOCKER=1      Nur Code + .env vorbereiten (Testlauf, kein Docker)
#
# Fernwartung (optional, nur Linux, best effort — siehe ops/DEPLOYMENT.md):
#   Liegt eine fernwartung.json im aktuellen Ordner (oder neben diesem Skript, oder
#   KASSA_FERNWARTUNG_KONFIG=/pfad/fernwartung.json), installiert das Skript TeamViewer Host
#   und ordnet das Gerät dem eigenen TeamViewer-Konto zu (Rollout-Konfiguration).
#   KASSA_FERNWARTUNG_NAME=...   Gerätename in der TeamViewer-Liste (Standard: Rückfrage/Hostname)
#   KASSA_FERNWARTUNG=1          Schritt erzwingen (auch mit KASSA_OHNE_DOCKER=1)
#   KASSA_OHNE_FERNWARTUNG=1     Schritt überspringen
#   KASSA_FERNWARTUNG_NEU=1      Bereits zugeordnetes Gerät erneut zuordnen (--reassign)
#   KASSA_TROCKENLAUF=1          NUR die geplanten Fernwartungs- und Leitstand-Schritte zeigen (Token maskiert)
#
# Leitstand (optional, siehe ops/DEPLOYMENT.md): Liegt eine leitstand.json im aktuellen Ordner (oder
# neben diesem Skript, oder KASSA_LEITSTAND_KONFIG=/pfad/leitstand.json), trägt das Skript
# LEITSTAND_URL und LEITSTAND_TOKEN in die .env ein — die Kassa meldet dann alle ~60 s ihren
# technischen Zustand an den Leitstand. Ohne Datei bleibt alles, wie es ist.
#   KASSA_LEITSTAND=1            Schritt erzwingen (auch mit KASSA_OHNE_DOCKER=1) und fehlende Konfiguration melden
#   KASSA_OHNE_LEITSTAND=1       Schritt überspringen
#
set -euo pipefail

KASSA_DIR="${KASSA_DIR:-$HOME/kassa}"
KASSA_BRANCH="${KASSA_BRANCH:-master}"
REPO="maverick-2bit/kassa"
TARURL="https://github.com/${REPO}/archive/refs/heads/${KASSA_BRANCH}.tar.gz"

# ── Ausgabe-Helfer ───────────────────────────────────────────────────────────
if [ -t 1 ]; then
  C_G=$'\033[32m'; C_C=$'\033[36m'; C_Y=$'\033[33m'; C_R=$'\033[31m'; C_0=$'\033[0m'
else
  C_G=''; C_C=''; C_Y=''; C_R=''; C_0=''
fi
schritt()  { printf '\n%s▶ %s%s\n' "$C_C" "$*" "$C_0"; }
ok()       { printf '%s✓ %s%s\n' "$C_G" "$*" "$C_0"; }
hinweis()  { printf '%s… %s%s\n' "$C_Y" "$*" "$C_0"; }
fehler()   { printf '%s✗ %s%s\n' "$C_R" "$*" "$C_0" 1>&2; }
abbruch()  { fehler "$*"; exit 1; }

# ── Plattform erkennen ───────────────────────────────────────────────────────
case "$(uname -s)" in
  Darwin) PLATTFORM="macos" ;;
  Linux)  PLATTFORM="linux" ;;
  *)      abbruch "Nicht unterstütztes Betriebssystem: $(uname -s) — nur macOS und Linux/Raspberry Pi." ;;
esac

# sudo nur unter Linux und nur, wenn nicht bereits root
SUDO=""
if [ "$PLATTFORM" = "linux" ] && [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then SUDO="sudo"
  else abbruch "sudo wird benötigt (oder das Skript als root ausführen)."; fi
fi

printf '\n%s══════════════════════════════════════════%s\n' "$C_G" "$C_0"
printf   '%s  Kassa POS — Setup / Update  (%s)%s\n' "$C_G" "$PLATTFORM" "$C_0"
printf   '%s══════════════════════════════════════════%s\n' "$C_G" "$C_0"

# ─────────────────────────────────────────────────────────────────────────────
# Fernwartung (optional, ops/fernwartung.sh): Konfiguration + Bibliothek finden
# ─────────────────────────────────────────────────────────────────────────────
SKRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo .)"

# fernwartung.json: ausdrücklicher Pfad → aktueller Ordner → neben diesem Skript (leer, wenn keine)
fw_konfig_finden() {
  local k
  if [ -n "${KASSA_FERNWARTUNG_KONFIG:-}" ]; then printf '%s' "$KASSA_FERNWARTUNG_KONFIG"; return 0; fi
  for k in "$PWD/fernwartung.json" "$SKRIPT_DIR/fernwartung.json"; do
    [ -f "$k" ] && { printf '%s' "$k"; return 0; }
  done
  return 1
}

# Bibliothek laden: neben dem Skript (Checkout) → im gespiegelten Code → direkt von GitHub.
# Liefert 0, wenn die Funktionen verfügbar sind. NIE fatal.
fw_bibliothek_laden() {
  local k dl
  for k in "$SKRIPT_DIR/fernwartung.sh" "$KASSA_DIR/ops/fernwartung.sh"; do
    # shellcheck disable=SC1090
    [ -f "$k" ] && { . "$k"; return 0; }
  done
  dl="$(mktemp 2>/dev/null)" || return 1
  if curl -fsSL -o "$dl" "https://raw.githubusercontent.com/${REPO}/${KASSA_BRANCH}/ops/fernwartung.sh" 2>/dev/null; then
    # shellcheck disable=SC1090
    . "$dl"; rm -f "$dl"; return 0
  fi
  rm -f "$dl"; return 1
}

# leitstand.json: ausdrücklicher Pfad → aktueller Ordner → neben diesem Skript (leer, wenn keine)
ld_konfig_finden() {
  local k
  if [ -n "${KASSA_LEITSTAND_KONFIG:-}" ]; then printf '%s' "$KASSA_LEITSTAND_KONFIG"; return 0; fi
  for k in "$PWD/leitstand.json" "$SKRIPT_DIR/leitstand.json"; do
    [ -f "$k" ] && { printf '%s' "$k"; return 0; }
  done
  return 1
}

# Bibliothek laden: neben dem Skript (Checkout) → im gespiegelten Code → direkt von GitHub.
# Liefert 0, wenn die Funktionen verfügbar sind. NIE fatal.
ld_bibliothek_laden() {
  local k dl
  for k in "$SKRIPT_DIR/leitstand.sh" "$KASSA_DIR/ops/leitstand.sh"; do
    # shellcheck disable=SC1090
    [ -f "$k" ] && { . "$k"; return 0; }
  done
  dl="$(mktemp 2>/dev/null)" || return 1
  if curl -fsSL -o "$dl" "https://raw.githubusercontent.com/${REPO}/${KASSA_BRANCH}/ops/leitstand.sh" 2>/dev/null; then
    # shellcheck disable=SC1090
    . "$dl"; rm -f "$dl"; return 0
  fi
  rm -f "$dl"; return 1
}

# Fehlendes Debian/Ubuntu-Paket nachinstallieren (nur Linux, nur mit apt-get)
linux_paket() { # $1 = Befehl, $2 = Paketname
  command -v "$1" >/dev/null 2>&1 && return 0
  if command -v apt-get >/dev/null 2>&1; then
    hinweis "Installiere fehlendes Paket: $2"
    $SUDO apt-get update -qq && $SUDO apt-get install -y -qq "$2"
  fi
}

# ─────────────────────────────────────────────────────────────────────────────
# Trockenlauf: NUR die geplanten Fernwartungs- und Leitstand-Schritte zeigen, nichts verändern
# ─────────────────────────────────────────────────────────────────────────────
if [ "${KASSA_TROCKENLAUF:-0}" = "1" ]; then
  hinweis "Trockenlauf: Es wird nichts installiert oder verändert — die Kassa-Installation selbst"
  hinweis "wird nicht simuliert, angezeigt werden nur die Schritte der Fernwartung und des Leitstands."
  fw_k="$(fw_konfig_finden || true)"
  ld_k="$(ld_konfig_finden || true)"
  { [ -n "$fw_k" ] || [ -n "$ld_k" ]; } || abbruch "Weder fernwartung.json noch leitstand.json gefunden (in den aktuellen Ordner legen oder KASSA_FERNWARTUNG_KONFIG / KASSA_LEITSTAND_KONFIG=<Pfad> setzen)."
  if [ -n "$fw_k" ]; then
    fw_bibliothek_laden || abbruch "Fernwartungs-Bibliothek (ops/fernwartung.sh) nicht gefunden und nicht ladbar."
    ( set +e; fw_ausfuehren "$fw_k" "${KASSA_FERNWARTUNG_NAME:-}" "${KASSA_FERNWARTUNG_NEU:-0}" 1 )
  fi
  if [ -n "$ld_k" ]; then
    ld_bibliothek_laden || abbruch "Leitstand-Bibliothek (ops/leitstand.sh) nicht gefunden und nicht ladbar."
    ( set +e; ld_ausfuehren "$ld_k" "$KASSA_DIR" 1 "$PLATTFORM" )
  fi
  exit 0
fi

# ─────────────────────────────────────────────────────────────────────────────
# 1. Docker sicherstellen
# ─────────────────────────────────────────────────────────────────────────────
DOCKER="docker"          # ggf. später auf "sudo docker" umgestellt
daemon_ok() { $DOCKER info >/dev/null 2>&1; }

warte_auf_docker() {
  schritt "Warte, bis der Docker-Dienst bereit ist …"
  i=0
  while [ "$i" -lt 90 ]; do
    if daemon_ok; then ok "Docker läuft"; return 0; fi
    sleep 2; i=$((i + 1))
  done
  return 1
}

if [ "${KASSA_OHNE_DOCKER:-0}" != "1" ]; then
  if command -v docker >/dev/null 2>&1 && daemon_ok; then
    ok "Docker ist installiert und läuft"
  elif [ "$PLATTFORM" = "macos" ]; then
    if ! command -v docker >/dev/null 2>&1; then
      schritt "Docker Desktop installieren"
      if command -v brew >/dev/null 2>&1; then
        brew install --cask docker
      else
        abbruch "Weder Docker noch Homebrew gefunden. Bitte Docker Desktop installieren:
    https://www.docker.com/products/docker-desktop/
  (oder erst Homebrew von https://brew.sh) und das Skript erneut ausführen."
      fi
    fi
    schritt "Starte Docker Desktop"
    open -a Docker || true
    warte_auf_docker || abbruch "Docker Desktop wurde nicht bereit. Bitte einmal manuell öffnen (Wal-Symbol in der Menüleiste) und das Skript erneut ausführen."
  else
    # Linux / Raspberry Pi
    schritt "Docker installieren (offizielles get.docker.com-Skript)"
    linux_paket curl curl
    curl -fsSL https://get.docker.com | $SUDO sh
    $SUDO systemctl enable --now docker 2>/dev/null || true
    # Zugriff ohne sudo: Benutzer in die docker-Gruppe (wirkt erst nach Ab-/Anmeldung)
    if [ -n "$SUDO" ] && ! id -nG "$USER" 2>/dev/null | tr ' ' '\n' | grep -qx docker; then
      $SUDO usermod -aG docker "$USER" 2>/dev/null || true
      hinweis "Benutzer '$USER' zur docker-Gruppe hinzugefügt — für 'docker' ohne sudo einmal ab- und wieder anmelden."
    fi
    # In DIESER Sitzung fehlt die Gruppen-Mitgliedschaft noch → ggf. via sudo ansprechen
    if ! daemon_ok && [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      DOCKER="$SUDO docker"
    fi
    daemon_ok || abbruch "Docker-Dienst ist nicht erreichbar."
    ok "Docker läuft"
  fi

  # Compose v2 (Plugin) prüfen
  if ! $DOCKER compose version >/dev/null 2>&1; then
    if [ "$PLATTFORM" = "linux" ]; then linux_paket docker-compose-plugin docker-compose-plugin; fi
    $DOCKER compose version >/dev/null 2>&1 || abbruch "Docker Compose (v2) fehlt. Linux: '$SUDO apt-get install -y docker-compose-plugin'."
  fi
fi

# ─────────────────────────────────────────────────────────────────────────────
# 2. Quellcode laden (nach $KASSA_DIR spiegeln, .env bleibt erhalten)
# ─────────────────────────────────────────────────────────────────────────────
schritt "Lade aktuellen Quellcode (Branch: $KASSA_BRANCH)"
linux_paket curl curl
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$TARURL" | tar -xz -C "$tmp" || abbruch "Download/Entpacken fehlgeschlagen — Internetverbindung prüfen."
quelle="$tmp/kassa-${KASSA_BRANCH}"
[ -d "$quelle" ] || abbruch "Entpacktes Verzeichnis nicht gefunden ($quelle)."

mkdir -p "$KASSA_DIR"
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete --exclude='/.env' "$quelle"/ "$KASSA_DIR"/
else
  # Fallback ohne rsync (spiegelt additiv; .env bleibt unangetastet)
  ( cd "$quelle" && find . -mindepth 1 -maxdepth 1 ! -name .env -exec cp -R {} "$KASSA_DIR"/ \; )
fi
ok "Code liegt in $KASSA_DIR"

# ─────────────────────────────────────────────────────────────────────────────
# 3. .env beim ersten Lauf erzeugen (Secrets generieren)
# ─────────────────────────────────────────────────────────────────────────────
schritt "Konfiguration (.env)"
envf="$KASSA_DIR/.env"
gen_secret() { # $1 = Anzahl Bytes → 2*$1 Hex-Zeichen (RKSV-sicher, nur [0-9a-f])
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex "$1"
  else LC_ALL=C od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; fi
}
if [ -f "$envf" ]; then
  ok "Bestehende .env gefunden — bleibt unverändert (Update-Modus)"
else
  [ -f "$KASSA_DIR/.env.example" ] || abbruch ".env.example fehlt im Quellcode."
  [ "$PLATTFORM" = "linux" ] && linux_paket openssl openssl
  PW="$(gen_secret 16)"; MP="$(gen_secret 20)"; JW="$(gen_secret 32)"
  sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${PW}|" \
      -e "s|^MASTER_PASSPHRASE=.*|MASTER_PASSPHRASE=${MP}|" \
      -e "s|^JWT_SECRET=.*|JWT_SECRET=${JW}|" \
      "$KASSA_DIR/.env.example" > "$envf"
  chmod 600 "$envf" 2>/dev/null || true
  ok ".env mit sicheren Zufalls-Secrets erstellt"
  hinweis "WICHTIG: Sichere eine Kopie der .env an einem sicheren Ort!"
  hinweis "Die MASTER_PASSPHRASE darf NIE geändert werden oder verloren gehen —"
  hinweis "sonst sind die RKSV-Signaturen der bereits erstellten Belege unbrauchbar."
fi

# Ports aus der .env lesen (für die URL-Tabelle)
env_port() { # $1 = Name, $2 = Default
  v="$(grep -E "^$1=" "$envf" 2>/dev/null | head -1 | cut -d= -f2 | tr -dc '0-9')"
  [ -n "$v" ] && echo "$v" || echo "$2"
}

# ─────────────────────────────────────────────────────────────────────────────
# 3a. Leitstand (optional): URL + Token der Status-Meldung in die .env eintragen.
#     Liegt eine leitstand.json bereit, schreibt der Schritt LEITSTAND_URL und LEITSTAND_TOKEN in die
#     .env der Box (die Kassa im Container braucht das Token zum Senden). Ohne Datei passiert nichts —
#     bereits eingetragene Werte bleiben unangetastet. Bewusst VOR dem Container-Build: Docker Compose
#     liest die .env beim Start. Das Token erscheint in keiner Ausgabe. Fehler hier brechen die
#     Kassa-Installation NIE ab.
# ─────────────────────────────────────────────────────────────────────────────
if [ "${KASSA_OHNE_LEITSTAND:-0}" != "1" ]; then
  ld_k="$(ld_konfig_finden || true)"
  if [ -n "$ld_k" ] || [ "${KASSA_LEITSTAND:-0}" = "1" ]; then
    if ld_bibliothek_laden; then
      [ -n "$ld_k" ] || ld_k="$PWD/leitstand.json"
      ( set +e; ld_ausfuehren "$ld_k" "$KASSA_DIR" 0 "$PLATTFORM" ) || true
    else
      hinweis "Leitstand übersprungen: Bibliothek (ops/leitstand.sh) nicht ladbar. Die Kassa wird trotzdem installiert — später erneut ausführen."
    fi
  elif [ "${KASSA_OHNE_DOCKER:-0}" != "1" ]; then
    printf '\n   (Leitstand: keine leitstand.json gefunden — übersprungen. Siehe ops/DEPLOYMENT.md)\n'
  fi
fi

# ─────────────────────────────────────────────────────────────────────────────
# 3b. Fernwartung (optional, nur Linux): TeamViewer Host installieren + dem Konto zuordnen
#     Bewusst VOR dem Container-Build: Hakt der Build, ist die Box trotzdem aus der Ferne
#     erreichbar. Fehler hier brechen die Kassa-Installation NIE ab.
# ─────────────────────────────────────────────────────────────────────────────
FW_AKTIV=0
if [ "${KASSA_OHNE_FERNWARTUNG:-0}" != "1" ]; then
  fw_k="$(fw_konfig_finden || true)"
  # Mit KASSA_OHNE_DOCKER=1 (Testlauf) nur auf ausdrücklichen Wunsch — nie versehentlich TeamViewer installieren
  if { [ -n "$fw_k" ] || [ "${KASSA_FERNWARTUNG:-0}" = "1" ]; } && { [ "${KASSA_OHNE_DOCKER:-0}" != "1" ] || [ "${KASSA_FERNWARTUNG:-0}" = "1" ]; }; then
    if [ "$PLATTFORM" != "linux" ]; then
      hinweis "Fernwartung wird nur unter Linux unterstützt (macOS: TeamViewer Host von Hand installieren)."
    elif fw_bibliothek_laden; then
      FW_AKTIV=1
      [ -n "$fw_k" ] || fw_k="$PWD/fernwartung.json"
      fw_name="${KASSA_FERNWARTUNG_NAME:-}"
      if [ -z "$fw_name" ] && [ -t 1 ] && [ -r /dev/tty ] && [ -z "$(fw_status_feld "$FW_STATUS_DATEI_STANDARD" alias 2>/dev/null || true)" ]; then
        printf '\nName dieser Kasse in der TeamViewer-Geräteliste (Enter = %s): ' "$(hostname)"
        read -r fw_name < /dev/tty || fw_name=""
      fi
      ( set +e; fw_ausfuehren "$fw_k" "$fw_name" "${KASSA_FERNWARTUNG_NEU:-0}" 0 ) || true
    else
      hinweis "Fernwartung übersprungen: Bibliothek (ops/fernwartung.sh) nicht ladbar. Die Kassa wird trotzdem installiert — später erneut ausführen."
    fi
  elif [ "${KASSA_OHNE_DOCKER:-0}" != "1" ]; then
    printf '\n   (Fernwartung: keine fernwartung.json gefunden — übersprungen. Siehe ops/DEPLOYMENT.md)\n'
  fi
fi

if [ "${KASSA_OHNE_DOCKER:-0}" = "1" ]; then
  schritt "Testlauf (KASSA_OHNE_DOCKER=1): Docker-Build und Start übersprungen"
  ok "Code + .env liegen bereit in $KASSA_DIR"
  exit 0
fi

# ─────────────────────────────────────────────────────────────────────────────
# 4. Container bauen + starten
# ─────────────────────────────────────────────────────────────────────────────
if [ "$PLATTFORM" = "linux" ]; then
  # Warnung bei knappem RAM (Vite-Builds von 8 Frontends sind speicherhungrig)
  memkb="$(grep -E '^MemTotal:' /proc/meminfo 2>/dev/null | tr -dc '0-9' || echo 0)"
  if [ "${memkb:-0}" -gt 0 ] && [ "$memkb" -lt 3800000 ]; then
    hinweis "Wenig Arbeitsspeicher erkannt (< 4 GB). Der erste Build kann lange dauern oder"
    hinweis "am Speicher scheitern. Empfehlung: Raspberry Pi 4/5 mit ≥ 4 GB + vergrößerter"
    hinweis "Swap (z. B. /etc/dphys-swapfile: CONF_SWAPSIZE=2048, dann 'sudo dphys-swapfile setup && sudo dphys-swapfile swapon')."
  fi
fi

schritt "Baue und starte alle Container — der erste Lauf dauert einige Minuten (auf dem Raspberry Pi ggf. 15–40 Min.) …"
( cd "$KASSA_DIR" && $DOCKER compose up -d --build ) || abbruch "docker compose up fehlgeschlagen — Ausgabe oben prüfen."
ok "Container laufen"

# Fernwartungs-Status für die Kassa sichtbar machen (Einstellungen → System → Fernwartung) —
# auch ohne neuen Fernwartungs-Lauf, wenn dieses Gerät schon eingerichtet ist (der Status folgt der
# Box, z. B. nach „docker compose down -v" oder einer Neuinstallation der Container)
fw_status_vorhanden="${KASSA_STATE_DIR:-/var/lib/kassa-pos}/fernwartung-status.json"
if [ "${KASSA_OHNE_FERNWARTUNG:-0}" != "1" ] && { [ "$FW_AKTIV" = "1" ] || [ -f "$fw_status_vorhanden" ]; }; then
  { [ "$FW_AKTIV" = "1" ] || fw_bibliothek_laden; } && ( set +e; fw_veroeffentliche_ergebnis "$KASSA_DIR" ) || true
fi

# ─────────────────────────────────────────────────────────────────────────────
# 5. Auf die Kassa warten (Gesundheitscheck)
# ─────────────────────────────────────────────────────────────────────────────
FRONTEND_PORT="$(env_port FRONTEND_PORT 80)"
schritt "Warte auf die Kassa (Gesundheitscheck)"
gesund=0; i=0
while [ "$i" -lt 60 ]; do
  if curl -fsS "http://localhost:${FRONTEND_PORT}/api/health" >/dev/null 2>&1; then gesund=1; break; fi
  sleep 3; i=$((i + 1))
done
if [ "$gesund" = "1" ]; then
  ok "Kassa antwortet"
else
  hinweis "Kassa antwortet noch nicht — der erste Start kann dauern."
  hinweis "Status prüfen:  cd $KASSA_DIR && $DOCKER compose ps   bzw.   $DOCKER compose logs backend"
fi

# ─────────────────────────────────────────────────────────────────────────────
# 6. Geräte-URLs anzeigen
# ─────────────────────────────────────────────────────────────────────────────
if [ "$PLATTFORM" = "macos" ]; then
  lan_ip="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
else
  lan_ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
fi
[ -n "${lan_ip:-}" ] || lan_ip="<IP-dieses-Geräts>"

# Label|ENV-Variable|Default-Port  (keine assoziativen Arrays → bash 3.2/macOS-tauglich)
DIENSTE="Kassa (Haupt-App)|FRONTEND_PORT|80
KDS Küche/Schank|KDS_PORT|8080
Kundendisplay|KUNDENDISPLAY_PORT|8081
Gast-Bestellung|GAST_PORT|8082
Kellner-App|KELLNER_PORT|8083
SB-Terminal|TERMINAL_PORT|8084
Abholmonitor|ABHOLMONITOR_PORT|8085
Ticket-App|TICKETS_PORT|8086
Einlass-App|EINLASS_PORT|8087"

printf '\n%s═════════════════════════════════════════════%s\n' "$C_G" "$C_0"
printf   '%s  Kassa POS ist installiert!%s\n' "$C_G" "$C_0"
printf   '%s═════════════════════════════════════════════%s\n' "$C_G" "$C_0"
printf '\n%s Geräte-URLs (im selben Netzwerk):%s\n' "$C_C" "$C_0"
echo "$DIENSTE" | while IFS='|' read -r label var def; do
  [ -n "$label" ] || continue
  port="$(env_port "$var" "$def")"
  if [ "$port" = "80" ]; then suffix=""; else suffix=":$port"; fi
  printf '   %-20s http://%s%s\n' "${label}:" "$lan_ip" "$suffix"
done

hp="$(env_port FRONTEND_PORT 80)"
if [ "$hp" = "80" ]; then lokal="http://localhost"; else lokal="http://localhost:$hp"; fi
printf '\n%s Erste Schritte:%s\n' "$C_C" "$C_0"
printf '   1. Hier öffnen:  %s\n' "$lokal"
printf '   2. Setup-Assistent ausfüllen (Firma, Kasse, Admin) — RKSV-Testmodus wählen\n'
printf '   3. Bondrucker: Einstellungen → Hardware → IP des LAN-Druckers eintragen + Testdruck\n'
printf '\n%s Update später:%s dieses Skript erneut ausführen (Daten bleiben erhalten).\n' "$C_Y" "$C_0"
if [ "$PLATTFORM" = "macos" ]; then
  printf '%s Autostart:%s in Docker Desktop → Einstellungen → „Start Docker Desktop when you sign in" aktivieren;\n' "$C_Y" "$C_0"
  printf '            die Container starten dank restart-Policy dann automatisch mit.\n'
else
  printf '%s Autostart:%s eingerichtet — Docker-Dienst ist aktiviert, die Container kommen nach\n' "$C_Y" "$C_0"
  printf '            jedem Neustart automatisch hoch (restart: unless-stopped).\n'
fi
printf '\n'
