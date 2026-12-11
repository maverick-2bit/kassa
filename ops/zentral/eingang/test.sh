#!/bin/sh
# =============================================================================
# Verhaltenstest des Eingangs mit ECHTEM Caddy (braucht Docker, läuft in der CI):
# gesperrte Wege, Einrichtung auf/zu, Trennung der Kunden, HTTPS-Kopfzeilen.
#
#   sh ops/zentral/eingang/test.sh
# =============================================================================
set -eu
export MSYS_NO_PATHCONV=1   # Git Bash (Windows): Pfade IM Container nicht umschreiben

HIER=$(cd "$(dirname "$0")" && pwd)
IMAGE=$(sed -n 's/^ *image: *//p' "$HIER/docker-compose.yml" | head -n 1)
NETZ="kassa-eingang-test-$$"
TMP=$(mktemp -d)
aufraeumen() {
  docker rm -f "$NETZ-caddy" "$NETZ-berta" "$NETZ-carla" >/dev/null 2>&1 || true
  docker network rm "$NETZ" >/dev/null 2>&1 || true
  cd /; rm -rf "$TMP"
}
trap aufraeumen EXIT

mkdir "$TMP/adressen"
seite() { # kunde app einrichtung
  printf '%s.%s.example.test {\n\timport gesperrt\n\timport %s\n\timport app kassa-%s-%s\n}\n' "$2" "$1" "$3" "$1" "$2"
}
{ seite berta kasse einrichtung_zu; } > "$TMP/adressen/berta.caddy"
{ seite carla kasse 'einrichtung_auf 203.0.113.7'; } > "$TMP/adressen/carla.caddy"
cp "$HIER/Caddyfile" "$TMP/Caddyfile"

docker network create "$NETZ" >/dev/null
for kunde in berta carla; do
  # Attrappe der App: antwortet mit dem Kundennamen
  docker run -d --name "$NETZ-$kunde" --network "$NETZ" --network-alias "kassa-$kunde-kasse" \
    "$IMAGE" caddy respond --listen :8090 "app-$kunde" >/dev/null
done
# Dateien hineinkopieren statt einbinden (geht auch mit Docker Desktop unter Windows)
cd "$TMP"
docker create --name "$NETZ-caddy" --network "$NETZ" \
  --network-alias kasse.berta.example.test --network-alias kasse.carla.example.test \
  -e ACME_EMAIL=test@example.test -e KASSA_CADDY_ZUSATZ=local_certs \
  "$IMAGE" >/dev/null
docker cp Caddyfile "$NETZ-caddy:/etc/caddy/Caddyfile"
docker cp adressen "$NETZ-caddy:/etc/kassa-adressen"
docker start "$NETZ-caddy" >/dev/null

hole() { # host pfad → Statuszeile, Kopfzeilen, Inhalt
  docker exec "$NETZ-berta" wget -q -S -O - --no-check-certificate "https://$1$2" 2>&1 || true
}
i=0
until hole kasse.berta.example.test / | grep -q app-berta; do
  i=$((i + 1)); [ "$i" -lt 30 ] || { docker logs "$NETZ-caddy"; echo "Caddy antwortet nicht"; exit 1; }
  sleep 1
done

FEHL=0
pruefe() { # text host pfad erwartet
  if hole "$2" "$3" | grep -q -- "$4"; then echo "  [ok]   $1"; else echo "  [FAIL] $1"; FEHL=1; hole "$2" "$3"; fi
}
B=kasse.berta.example.test; C=kasse.carla.example.test
pruefe "Berta landet bei Berta"                  $B /                          app-berta
pruefe "Carla landet bei Carla"                  $C /                          app-carla
pruefe "HSTS gesetzt"                            $B /                          'trict-.ransport-.ecurity'
pruefe "Anmeldung kommt durch"                   $B /api/auth/pin-info         app-berta
pruefe "Beleg des Gasts kommt durch"             $B /api/oeffentlich/beleg/x   app-berta
pruefe "Echtzeit-Strom kommt durch"              $B /sse/events                app-berta
for pfad in /api/gast/karte /api/terminal/sortiment /api/selfcheckout /api/buchung/x /api/ticketshop/events/x \
            /api/pruefung/x /api/stripe/webhook /api/webhooks/x/y /api/werbefolien/public/x /api/monitoring/status \
            /api/netzscan /sse/display /sse/abholung /api/%67ast/karte; do
  pruefe "gesperrt: $pfad"                       $B "$pfad"                    ' 404 '
done
pruefe "Einrichtung zu"                          $B /api/setup                 ' 403 '
pruefe "Einrichtung zu (Signaturkarte)"          $B /api/setup/signaturkarte   ' 403 '
pruefe "Status der Einrichtung kommt durch"      $B /api/setup/status          app-berta
pruefe "Einrichtung offen: fremde Adresse nicht" $C /api/setup                 ' 403 '

# Einrichtung für genau die Adresse dieser Attrappe öffnen
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$NETZ-berta")
seite carla kasse "einrichtung_auf $ip" > carla.caddy
docker cp carla.caddy "$NETZ-caddy:/etc/kassa-adressen/carla.caddy"
docker exec "$NETZ-caddy" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1
pruefe "Einrichtung offen: eigene Adresse"       $C /api/setup                 app-carla
pruefe "… bei Berta weiterhin zu"                $B /api/setup                 ' 403 '

[ "$FEHL" -eq 0 ] && echo "Alles bestanden."
exit "$FEHL"
