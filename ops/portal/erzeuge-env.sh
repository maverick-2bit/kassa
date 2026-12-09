#!/bin/sh
# =============================================================================
# Legt ops/portal/.env aus .env.example an und füllt die drei Geheimnisse
# (Datenbank-Passwort, Sitzungs-Schlüssel, Master-Key) mit Zufallswerten.
#
#   sh erzeuge-env.sh                 # im Ordner ops/portal
#   sh erzeuge-env.sh service.firma.at chef@firma.at   # Domain + Let's-Encrypt-Kontakt gleich mit
#
# Überschreibt nie eine vorhandene .env (die Geheimnisse darin sind nicht ersetzbar).
# =============================================================================
set -eu

ordner=$(cd "$(dirname "$0")" && pwd)
ziel="$ordner/.env"
vorlage="$ordner/.env.example"

if [ -e "$ziel" ]; then
  echo "Abbruch: $ziel gibt es schon — sie wird nicht überschrieben." >&2
  echo "(Ein neuer PORTAL_MASTER_KEY würde alle Authenticator-Apps ungültig machen.)" >&2
  exit 1
fi
[ -r "$vorlage" ] || { echo "Abbruch: Vorlage $vorlage fehlt." >&2; exit 1; }

# 32 Zufallsbytes als 64 Hex-Zeichen — nur [0-9a-f], passt unverändert in URL und .env
zufall() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

domain=${1:-}
email=${2:-}

umask 077
sed \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(zufall)|" \
  -e "s|^PORTAL_JWT_SECRET=.*|PORTAL_JWT_SECRET=$(zufall)|" \
  -e "s|^PORTAL_MASTER_KEY=.*|PORTAL_MASTER_KEY=$(zufall)|" \
  "$vorlage" > "$ziel"

if [ -n "$domain" ]; then
  sed -i.bak "s|^PORTAL_DOMAIN=.*|PORTAL_DOMAIN=$domain|" "$ziel" && rm -f "$ziel.bak"
fi
if [ -n "$email" ]; then
  sed -i.bak "s|^ACME_EMAIL=.*|ACME_EMAIL=$email|" "$ziel" && rm -f "$ziel.bak"
fi

echo "Angelegt: $ziel (nur für den Besitzer lesbar)."
grep -q '^PORTAL_DOMAIN=service.example.at$' "$ziel" && echo "Jetzt PORTAL_DOMAIN und ACME_EMAIL darin eintragen."
echo "Wichtig: PORTAL_MASTER_KEY zusammen mit den Datenbank-Sicherungen aufbewahren."
exit 0
