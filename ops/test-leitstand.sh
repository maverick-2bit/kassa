#!/usr/bin/env bash
#
# Kassa POS — Tests für den Linux-Leitstand-Schritt (ops/leitstand.sh, ops/install.sh).
#
# Läuft OHNE etwas zu installieren oder an einer echten .env zu verändern: docker, sudo, curl,
# uname und hostname werden durch Attrappen im Test-PATH ersetzt, alle Dateien entstehen in einem
# temporären Ordner. Geprüft werden u. a.: Konfiguration, .env-Bearbeitung (awk: ergänzen, ersetzen,
# unverändert lassen, CRLF/LF, doppelte Zeilen …), dass sich an allen übrigen Zeilen NICHTS ändert,
# Idempotenz, Fehlerfälle — und dass das Token in KEINER Ausgabe vorkommt.
#
# Aufruf:  bash ops/test-leitstand.sh        (Exit-Code 0 = alles bestanden)
# Braucht python3 oder jq (wie der Leitstand-Schritt selbst) und awk.

set -u
export PYTHONUTF8=1   # python3 unter Windows soll UTF-8 schreiben (Linux: ohnehin Standard)
HIER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOKEN='tok_Dummy-0123456789abcdefXYZ'
TOKEN2='tok_Zweites-9876543210zyxwvuTSR'
URL='https://leitstand.example.at/api/v1/heartbeat'
KOPF='# --- Leitstand (vom Installer eingetragen, siehe ops/DEPLOYMENT.md) ---'

ANZAHL=0; FEHL=0
pruefe() { # $1 = Beschreibung, Rest = Befehl (Exit 0 = bestanden)
  local text="$1"; shift
  ANZAHL=$((ANZAHL + 1))
  if "$@"; then printf '  [ok]   %s\n' "$text"
  else printf '  [FAIL] %s\n' "$text"; FEHL=$((FEHL + 1)); fi
}
gruppe() { printf '\n%s\n' "$1"; }
enthaelt()      { case "$1" in *"$2"*) return 0 ;; *) return 1 ;; esac; }
enthaelt_nicht(){ case "$1" in *"$2"*) return 1 ;; *) return 0 ;; esac; }
ja() { [ "$1" = ja ]; }
# Inhalt einer Datei gleich dem erwarteten Text? ($2 mit printf-%b-Escapes: \n, \r) — byte-genau
datei_gleich() { # $1 = Datei, $2 = erwarteter Inhalt (%b)
  local e; e="$(mktemp)"; printf '%b' "$2" > "$e"
  cmp -s "$1" "$e"; local rc=$?; rm -f "$e"; return "$rc"
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
BIN="$TMP/bin"; mkdir -p "$BIN"
LOG="$TMP/aufrufe.log"; : > "$LOG"

# ── Attrappen ────────────────────────────────────────────────────────────────
# python3 vorhanden? Sonst (Windows/Git Bash) auf python zurückgreifen
if ! python3 -c 'import json' >/dev/null 2>&1; then
  for p in python /c/Python314/python.exe; do
    if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import json' >/dev/null 2>&1; then
      printf '#!/bin/sh\nexec "%s" "$@"\n' "$(command -v "$p")" > "$BIN/python3"; chmod +x "$BIN/python3"; break
    fi
  done
fi

cat > "$BIN/uname" <<'EOF'
#!/bin/sh
if [ "${1:-}" = "-s" ]; then echo Linux; else exec /usr/bin/uname "$@"; fi
EOF
cat > "$BIN/sudo" <<'EOF'
#!/bin/sh
exec "$@"
EOF
cat > "$BIN/id" <<'EOF'
#!/bin/sh
if [ "${1:-}" = "-u" ]; then echo 1000; else exec /usr/bin/id "$@"; fi
EOF
cat > "$BIN/hostname" <<'EOF'
#!/bin/sh
# „hostname -I" (GNU) gibt es nicht überall (z. B. Git Bash) — install.sh braucht es für die URL-Tabelle
if [ "${1:-}" = "-I" ]; then echo 192.168.1.50; else echo "${FAKE_HOSTNAME:-Kassa-PC 1}"; fi
EOF
cat > "$BIN/systemctl" <<EOF
#!/bin/sh
echo "systemctl \$*" >> "$LOG"
exit 0
EOF
cat > "$BIN/curl" <<EOF
#!/bin/sh
echo "curl \$*" >> "$LOG"
# Quellcode-Tarball (Download-Schritt von install.sh): winziger Ersatz aus dem Test
case "\$*" in *archive/refs/heads*) cat "\$TARBALL"; exit 0 ;; esac
# Bibliothek von GitHub (raw): die echte Datei aus diesem Checkout
case "\$*" in *raw.githubusercontent.com*ops/leitstand.sh*)
  while [ \$# -gt 0 ]; do [ "\$1" = "-o" ] && { cat "$HIER/leitstand.sh" > "\$2"; }; shift; done; exit 0 ;;
esac
while [ \$# -gt 0 ]; do [ "\$1" = "-o" ] && { echo "dummy" > "\$2"; }; shift; done
exit 0
EOF
# docker: schreibt den Aufruf mit; bei "compose up" hält es fest, ob die .env zu diesem Zeitpunkt schon den Leitstand enthielt
cat > "$BIN/docker" <<EOF
#!/bin/sh
echo "docker \$*" >> "$LOG"
case "\$*" in
  *"compose up"*) if [ -f ".env" ] && grep -q '^LEITSTAND_URL=' .env; then echo ja > "$TMP/env-vor-up"; else echo nein > "$TMP/env-vor-up"; fi ;;
esac
exit 0
EOF
chmod +x "$BIN/hostname" "$BIN/uname" "$BIN/sudo" "$BIN/id" "$BIN/systemctl" "$BIN/curl" "$BIN/docker"
export PATH="$BIN:$PATH"
export TARBALL="$TMP/kassa-master.tar.gz"

# Bibliothek laden
# shellcheck disable=SC1091
. "$HIER/leitstand.sh"

konfig_schreiben() { printf '%s' "$2" > "$TMP/$1"; }   # $1 = Dateiname, $2 = Inhalt
log_zeilen() { grep -c "$1" "$LOG" || true; }
JSON_OK="{ \"url\": \"$URL\", \"token\": \"$TOKEN\" }"
BASIS=$'POSTGRES_PASSWORD=pw1\nMASTER_PASSPHRASE=geheim-nie-aendern\nJWT_SECRET=jwt\nFRONTEND_PORT=80\n'

neues_ziel() { # $1 = Inhalt der .env (leer = keine .env) → Ordner auf stdout
  local z; z="$(mktemp -d "$TMP/ziel.XXXXXX")"
  [ -n "${1-}" ] && printf '%s' "$1" > "$z/.env"
  printf '%s' "$z"
}
neues_ziel_b() { # $1 = Inhalt der .env als printf-%b-Text (z. B. mit \r\n) — eine Befehlsersetzung würde den letzten Umbruch verschlucken
  local z; z="$(mktemp -d "$TMP/ziel.XXXXXX")"
  printf '%b' "$1" > "$z/.env"
  printf '%s' "$z"
}
setze_werte() { LD_URL="$URL"; LD_TOKEN="$TOKEN"; LD_HOSTNAME="KASSA-PC"; LD_OS="linux"; }

# ═════════════════════════════════════════════════════════════════════════════
gruppe "1. Kleine reine Funktionen"
# ═════════════════════════════════════════════════════════════════════════════
pruefe "Rechnername: unverändert"                      test "$(ld_rechnername KASSA-PC)" = "KASSA-PC"
pruefe "Rechnername: Leerzeichen, Anführungszeichen, #, \$ werden entfernt" test "$(ld_rechnername ' Kassa "PC" #1 $x ')" = 'KassaPC1x'
LANG_NAME="$(ld_rechnername "$(printf 'a%.0s' $(seq 1 100))")"
pruefe "Rechnername: höchstens 63 Zeichen"             test "${#LANG_NAME}" -eq 63
pruefe "Rechnername: nur Sonderzeichen → leer"         test -z "$(ld_rechnername '"§%&')"
LD_GEHEIMNISSE=("$TOKEN")
pruefe "Maskierung: bekanntes Token"                   test "$(ld_maskiere "x $TOKEN y")" = "x *** y"
LD_GEHEIMNISSE=()
pruefe "Maskierung: Sicherheitsnetz LEITSTAND_TOKEN=…" test "$(ld_maskiere 'LEITSTAND_TOKEN=geheim12345678')" = 'LEITSTAND_TOKEN=***'
pruefe "Maskierung: \"token\": \"…\""                    test "$(ld_maskiere '{ "token": "geheim12345678" }')" = '{ "token": "***" }'
pruefe "Maskierung: Bearer …"                          test "$(ld_maskiere 'Authorization: Bearer abc.def-123456')" = 'Authorization: Bearer ***'
pruefe "Maskierung: Text ohne Geheimnis bleibt"        test "$(ld_maskiere 'Leitstand: leitstand.example.at')" = 'Leitstand: leitstand.example.at'

# ═════════════════════════════════════════════════════════════════════════════
gruppe "2. Konfiguration"
# ═════════════════════════════════════════════════════════════════════════════
konfig_schreiben ok.json "$JSON_OK"
ld_konfig_lesen "$TMP/ok.json"; rc=$?
pruefe "Gültige Konfiguration"                          test "$rc" -eq 0 -a "$LD_URL" = "$URL" -a "$LD_TOKEN" = "$TOKEN" -a "$LD_URL_HOST" = "leitstand.example.at"
pruefe "Token steht in der Geheimnisliste"              test "${LD_GEHEIMNISSE[0]:-}" = "$TOKEN"
pruefe "Konfig-Verzeichnis = Ordner der Datei"          test "$LD_KONFIG_DIR" = "$TMP"

fehler_bei() { # $1 = Dateiname, $2 = JSON → Ergebnis in rc, Fehlertext in FT
  konfig_schreiben "$1" "$2"; ld_konfig_lesen "$TMP/$1"; rc=$?; FT="${LD_FEHLER[*]-}"
}
fehler_bei f1.json '{ "token": "tok_Dummy-0123456789" }'
pruefe "url fehlt → Fehler (ohne Werte)"               test "$rc" -ne 0 -a "$(enthaelt "$FT" "'url'" && enthaelt_nicht "$FT" Dummy && echo ja)" = ja
fehler_bei f2.json "{ \"url\": \"$URL\" }"
pruefe "token fehlt → Fehler"                          test "$rc" -ne 0 -a "$(enthaelt "$FT" "'token'" && echo ja)" = ja
fehler_bei f3.json '{ }'
pruefe "Leeres Objekt → beide Felder bemängelt"        test "$rc" -ne 0 -a "${#LD_FEHLER[@]}" -eq 2
fehler_bei f4.json '{ "url": "  ", "token": "tok_Dummy-0123456789" }'
pruefe "url nur Leerzeichen → wie fehlend"             test "$rc" -ne 0 -a "$(enthaelt "$FT" "'url' fehlt" && echo ja)" = ja

for fall in \
  'http:// statt https://|http://leitstand.example.at/hb' \
  'ftp://|ftp://leitstand.example.at/hb' \
  'ohne Schema|leitstand.example.at/hb' \
  'Leerzeichen|https://leitstand.example.at/a b' \
  'Anführungszeichen|https://leitstand.example.at/a\"b' \
  'Dollarzeichen (Compose)|https://leitstand.example.at/a$b' \
  'Raute (Kommentar in .env)|https://leitstand.example.at/a#b' \
  'Zugangsdaten|https://benutzer:geheimes-pw@leitstand.example.at/hb' \
  'kein Host|https://' \
  'nur Pfad|https:///hb' ; do
  name="${fall%%|*}"; wert="${fall#*|}"
  fehler_bei f5.json "{ \"url\": \"$wert\", \"token\": \"$TOKEN\" }"
  pruefe "url ungültig ($name) → Fehler OHNE den Wert"  test "$rc" -ne 0 -a "$(enthaelt_nicht "$FT" geheimes-pw && enthaelt_nicht "$FT" leitstand.example && echo ja)" = ja
done
LANGE_URL="https://leitstand.example.at/$(printf 'a%.0s' $(seq 1 600))"
fehler_bei f6.json "{ \"url\": \"$LANGE_URL\", \"token\": \"$TOKEN\" }"
pruefe "url zu lang → Fehler"                          test "$rc" -ne 0
fehler_bei f7.json "{ \"url\": \"https://203.0.113.7:8443/api/v1/heartbeat?kasse=7&x=1\", \"token\": \"$TOKEN\" }"
pruefe "url mit IP, Port, Parametern: erlaubt, Host ohne Port" test "$rc" -eq 0 -a "$LD_URL_HOST" = "203.0.113.7"

for fall in 'zu kurz|kurz123' 'Leerzeichen|tok mit leerzeichen 12345' 'Dollarzeichen|tok$Dummy12345678' "Apostroph|tok'Dummy12345678" 'Raute|tok#Dummy12345678' 'Prozent|tok%Dummy12345678' 'Umlaut|tokÜDummy12345678'; do
  name="${fall%%|*}"; wert="${fall#*|}"
  fehler_bei t1.json "{ \"url\": \"$URL\", \"token\": \"$wert\" }"
  pruefe "token ungültig ($name) → Fehler OHNE den Wert" test "$rc" -ne 0 -a -z "$LD_TOKEN" -a "$(enthaelt_nicht "$FT" "$wert" && echo ja)" = ja
done
fehler_bei t2.json "{ \"url\": \"$URL\", \"token\": \"$(printf 'x%.0s' $(seq 1 513))\" }"
pruefe "token zu lang (513) → Fehler"                  test "$rc" -ne 0
fehler_bei t3.json "{ \"url\": \"$URL\", \"token\": \"A1._~:+/=-A1._~:+/=-A1._~\" }"
pruefe "token: alle erlaubten Sonderzeichen . _ ~ : + / = -" test "$rc" -eq 0
fehler_bei t4.json "{ \"url\": \"$URL\", \"token\": \"kurz\" }"
pruefe "auch ein ungültiges Token steht in der Geheimnisliste" test "${LD_GEHEIMNISSE[0]:-}" = "kurz"

fehler_bei w1.json "{ \"url\": \"$URL\", \"token\": \"$TOKEN\", \"tokenn\": \"x\", \"_kommentar\": \"egal\" }"
pruefe "Tippfehler im Feldnamen → Warnung; _Kommentar ohne Warnung" test "$rc" -eq 0 -a "${#LD_WARNUNGEN[@]}" -eq 1 -a "$(enthaelt "${LD_WARNUNGEN[0]}" tokenn && echo ja)" = ja
fehler_bei p1.json "{ \"url\": \"https://ERSETZEN-DURCH-DEN-HOST/hb\", \"token\": \"$TOKEN\" }"
pruefe "Nicht ersetzter Platzhalter in url → Fehler"   test "$rc" -ne 0 -a "$(enthaelt "$FT" Platzhalter && echo ja)" = ja
fehler_bei p2.json "{ \"url\": \"$URL\", \"token\": \"ERSETZEN-DURCH-DAS-TOKEN-DIESER-BOX\" }"
pruefe "Nicht ersetzter Platzhalter im Token → Fehler" test "$rc" -ne 0 -a "$(enthaelt "$FT" Platzhalter && echo ja)" = ja
konfig_schreiben k1.json "{ \"token\": \"$TOKEN\" \"url\": \"x\" }"
ld_konfig_lesen "$TMP/k1.json"; rc=$?
pruefe "Kaputtes JSON: Fehler OHNE Inhalt der Datei"   test "$rc" -ne 0 -a "$(enthaelt_nicht "${LD_FEHLER[*]}" "$TOKEN" && echo ja)" = ja
konfig_schreiben k2.json '[1,2,3]'
pruefe "JSON-Array statt Objekt → Fehler"              test "$(ld_konfig_lesen "$TMP/k2.json" || echo nein)" = nein
pruefe "Konfiguration fehlt → Fehler, kein Absturz"    test "$(ld_konfig_lesen "$TMP/gibt-es-nicht.json" || echo nein)" = nein
printf '\xef\xbb\xbf%s' "$JSON_OK" > "$TMP/bom.json"
pruefe "Datei mit BOM (Notepad) wird gelesen"          test "$(ld_konfig_lesen "$TMP/bom.json" && echo ja)" = ja
printf '{ "_kommentar": "K\xc3\xbcche & B\xc3\xbcro", "url": "%s", "token": "%s" }' "$URL" "$TOKEN" > "$TMP/umlaut.json"
pruefe "Datei mit Umlauten wird gelesen"               test "$(ld_konfig_lesen "$TMP/umlaut.json" && echo ja)" = ja
LD_GEHEIMNISSE=()

# Beispieldatei
BSP="$(cat "$HIER/leitstand.example.json")"
pruefe "Beispieldatei: gültiges JSON"                  test "$(ld_json_zeilen "$HIER/leitstand.example.json" >/dev/null 2>&1 && echo ja)" = ja
ld_konfig_lesen "$HIER/leitstand.example.json"; rc=$?
pruefe "Beispieldatei: unveränderte Platzhalter werden abgelehnt (url UND token)" test "$rc" -ne 0 -a "$(enthaelt "${LD_FEHLER[*]}" "'url'" && enthaelt "${LD_FEHLER[*]}" "'token'" && enthaelt "${LD_FEHLER[*]}" Platzhalter && echo ja)" = ja
BSP_OK="$(printf '%s' "$BSP" | sed -E "s|\"https://[^\"]*ERSETZEN[^\"]*\"|\"$URL\"|; s|\"[^\"]*ERSETZEN[^\"]*\"|\"$TOKEN\"|")"
konfig_schreiben bsp-ok.json "$BSP_OK"
ld_konfig_lesen "$TMP/bsp-ok.json"; rc=$?
pruefe "Beispieldatei: mit ersetzten Platzhaltern vollständig gültig, keine Warnung" test "$rc" -eq 0 -a "${#LD_WARNUNGEN[@]}" -eq 0
pruefe "Beispieldatei: enthält kein echtes Token"      test "$(enthaelt_nicht "$BSP" tok_ && echo ja)" = ja
pruefe ".gitignore schützt die echte Konfiguration"    test "$(grep -c -E '^ops/leitstand(\*\.local)?\.json[[:space:]]*$' "$HIER/../.gitignore" | tr -d '\r')" -ge 1 -a "$(grep -c 'ops/leitstand\*.local.json' "$HIER/../.gitignore")" -ge 1 -a "$(grep -c '^ops/leitstand.json' "$HIER/../.gitignore")" -ge 1

# ═════════════════════════════════════════════════════════════════════════════
gruppe "3. .env bearbeiten (awk: atomar, geprüft, nur wenn nötig)"
# ═════════════════════════════════════════════════════════════════════════════
BLOCK="\n$KOPF\nLEITSTAND_URL=$URL\nLEITSTAND_TOKEN=$TOKEN\nLEITSTAND_HOSTNAME=KASSA-PC\nLEITSTAND_OS=linux\n"

z="$(neues_ziel "$BASIS")"; setze_werte
ld_env_schreiben "$z/.env"; rc=$?
pruefe "Ergänzen: Leerzeile + Kopfzeile + vier Schlüssel am Ende, Rest unverändert" test "$rc" -eq 0 && datei_gleich "$z/.env" "POSTGRES_PASSWORD=pw1\nMASTER_PASSPHRASE=geheim-nie-aendern\nJWT_SECRET=jwt\nFRONTEND_PORT=80\n$BLOCK"
pruefe "Ergänzen: keine temporäre Datei bleibt liegen" test "$(ls -A "$z" | wc -l | tr -d ' ')" -eq 1
SUM1="$(cksum < "$z/.env")"; ZEIT1="$(ls -l --time-style=+%s "$z/.env" 2>/dev/null | awk '{print $6}')"; sleep 1.1
ld_env_schreiben "$z/.env"; rc=$?
pruefe "Zweiter Lauf: Rückgabe 10 (nichts zu tun), Datei bytegleich und nicht neu geschrieben" test "$rc" -eq 10 -a "$(cksum < "$z/.env")" = "$SUM1" -a "$(ls -l --time-style=+%s "$z/.env" 2>/dev/null | awk '{print $6}')" = "$ZEIT1"
LD_TOKEN="$TOKEN2"; ld_env_schreiben "$z/.env"; rc=$?
pruefe "Token-Wechsel: nur die Tokenzeile ändert sich, das alte Token ist weg" test "$rc" -eq 0 && datei_gleich "$z/.env" "POSTGRES_PASSWORD=pw1\nMASTER_PASSPHRASE=geheim-nie-aendern\nJWT_SECRET=jwt\nFRONTEND_PORT=80\n\n$KOPF\nLEITSTAND_URL=$URL\nLEITSTAND_TOKEN=$TOKEN2\nLEITSTAND_HOSTNAME=KASSA-PC\nLEITSTAND_OS=linux\n"
LD_HOSTNAME="ANDERER-PC"; LD_OS="andere"; ld_env_schreiben "$z/.env"; rc=$?
pruefe "Hostname nur wenn er fehlt (bleibt), Betriebssystem wird nachgezogen" test "$rc" -eq 0 -a "$(ld_env_wert "$z/.env" LEITSTAND_HOSTNAME)" = "KASSA-PC" -a "$(ld_env_wert "$z/.env" LEITSTAND_OS)" = "andere"

# CRLF bleibt erhalten — wo awk Dateien unverändert liest (Linux, macOS, Raspberry Pi). Das awk der Git-Bash-
# Umgebung unter Windows (MSYS) wandelt CRLF beim Lesen selbst in LF um; dort wird nur geprüft, dass die Werte stimmen.
AWK_BEHAELT_CR=0
case "$(printf 'a\r\n' | awk '{ print $0 }' | od -An -c)" in *'\r'*) AWK_BEHAELT_CR=1 ;; esac
z="$(neues_ziel_b 'POSTGRES_PASSWORD=pw1\r\nFRONTEND_PORT=80\r\n')"; setze_werte
ld_env_schreiben "$z/.env"
if [ "$AWK_BEHAELT_CR" = "1" ]; then
  pruefe "CRLF-Datei: neue Zeilen mit CRLF, vorhandene unverändert" datei_gleich "$z/.env" "POSTGRES_PASSWORD=pw1\r\nFRONTEND_PORT=80\r\n\r\n$KOPF\r\nLEITSTAND_URL=$URL\r\nLEITSTAND_TOKEN=$TOKEN\r\nLEITSTAND_HOSTNAME=KASSA-PC\r\nLEITSTAND_OS=linux\r\n"
else
  pruefe "CRLF-Datei (awk dieses Systems wandelt CRLF selbst um): alle Zeilen und Werte stimmen" test "$(ld_env_wert "$z/.env" POSTGRES_PASSWORD)" = "pw1" -a "$(ld_env_wert "$z/.env" FRONTEND_PORT)" = "80" -a "$(ld_env_wert "$z/.env" LEITSTAND_TOKEN)" = "$TOKEN"
fi
LD_TOKEN="$TOKEN2"; ld_env_schreiben "$z/.env"
if [ "$AWK_BEHAELT_CR" = "1" ]; then
  pruefe "CRLF-Datei: ersetzte Zeile behält ihr CRLF" datei_gleich "$z/.env" "POSTGRES_PASSWORD=pw1\r\nFRONTEND_PORT=80\r\n\r\n$KOPF\r\nLEITSTAND_URL=$URL\r\nLEITSTAND_TOKEN=$TOKEN2\r\nLEITSTAND_HOSTNAME=KASSA-PC\r\nLEITSTAND_OS=linux\r\n"
else
  pruefe "CRLF-Datei (awk wandelt selbst um): das neue Token steht, das alte nicht" test "$(ld_env_wert "$z/.env" LEITSTAND_TOKEN)" = "$TOKEN2" -a "$(grep -c "$TOKEN\$" "$z/.env")" -eq 0
fi

z="$(neues_ziel 'A=1')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "Datei ohne abschließenden Umbruch: nichts verklebt" test "$(head -n 2 "$z/.env" | tr '\n' '|')" = "A=1||"
pruefe "…und der Block steht darunter" test "$(grep -c '^LEITSTAND_URL=' "$z/.env")" -eq 1

z="$(neues_ziel $'# nur ein Kommentar\n')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "Kommentar-.env (wie .env.example): Block wird angehängt" test "$(grep -c '^LEITSTAND_TOKEN=' "$z/.env")" -eq 1
z="$(neues_ziel $'# LEITSTAND_URL=https://beispiel\n# LEITSTAND_TOKEN=\n')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "Ausgekommentierte Zeilen zählen nicht als vorhanden (bleiben stehen)" test "$(head -n 2 "$z/.env" | tr '\n' '|')" = "# LEITSTAND_URL=https://beispiel|# LEITSTAND_TOKEN=|" -a "$(grep -c '^LEITSTAND_URL=' "$z/.env")" -eq 1

z="$(neues_ziel $'A=1\nLEITSTAND_URL=https://alt.example.at/hb\nB=2\nLEITSTAND_URL=https://alt2.example.at/hb\nC=3\n')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "Doppelte Zeilen: ALLE ersetzt, Reihenfolge und Rest bleiben" test "$(grep -c "^LEITSTAND_URL=$URL\$" "$z/.env")" -eq 2 -a "$(sed -n '1p;3p;5p' "$z/.env" | tr '\n' '|')" = "A=1|B=2|C=3|"
z="$(neues_ziel $'export LEITSTAND_URL=https://alt.example.at/hb\n')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "„export LEITSTAND_URL=…\" wird erkannt und ersetzt" test "$(head -n 1 "$z/.env")" = "LEITSTAND_URL=$URL"
z="$(neues_ziel $'  LEITSTAND_URL  =  https://alt.example.at/hb  \n')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "Einrückung und Leerzeichen um das = werden erkannt" test "$(head -n 1 "$z/.env")" = "LEITSTAND_URL=$URL"
z="$(neues_ziel "LEITSTAND_URL=\"$URL\"
LEITSTAND_TOKEN='$TOKEN'
LEITSTAND_HOSTNAME=KASSA-PC
LEITSTAND_OS=linux
")"; setze_werte; ld_env_schreiben "$z/.env"; rc=$?
pruefe "Gleiche Werte in Anführungszeichen: nichts wird angefasst (Rückgabe 10)" test "$rc" -eq 10 && datei_gleich "$z/.env" "LEITSTAND_URL=\"$URL\"\nLEITSTAND_TOKEN='$TOKEN'\nLEITSTAND_HOSTNAME=KASSA-PC\nLEITSTAND_OS=linux\n"
z="$(neues_ziel $'LEITSTAND_URL=\nLEITSTAND_TOKEN=\n')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "Leere vorhandene Werte (LEITSTAND_URL=) werden gefüllt" test "$(ld_env_wert "$z/.env" LEITSTAND_URL)" = "$URL" -a "$(ld_env_wert "$z/.env" LEITSTAND_TOKEN)" = "$TOKEN"
z="$(neues_ziel $'MY_LEITSTAND_URL=x\nLEITSTAND_URL_ALT=y\n')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "Ähnliche Schlüssel (MY_LEITSTAND_URL, LEITSTAND_URL_ALT) bleiben unberührt" test "$(head -n 2 "$z/.env" | tr '\n' '|')" = "MY_LEITSTAND_URL=x|LEITSTAND_URL_ALT=y|" -a "$(ld_env_wert "$z/.env" LEITSTAND_URL)" = "$URL"
z="$(neues_ziel 'NAME=Küche & Büro ✓
')"; setze_werte; ld_env_schreiben "$z/.env"
pruefe "Umlaute und Sonderzeichen anderer Zeilen bleiben erhalten" test "$(head -n 1 "$z/.env")" = 'NAME=Küche & Büro ✓'
z="$(neues_ziel $'A=1\n')"; setze_werte; LD_TOKEN='tok\n1&2$3\0x'; ld_env_schreiben "$z/.env"
pruefe "Werte mit \\, &, \$ werden wörtlich geschrieben (kommen über die Umgebung, nicht über awk -v)" test "$(ld_env_wert "$z/.env" LEITSTAND_TOKEN)" = 'tok\n1&2$3\0x'
z="$(neues_ziel $'A=1\n')"; setze_werte; LD_HOSTNAME=""; ld_env_schreiben "$z/.env"
pruefe "Ohne Rechnername wird LEITSTAND_HOSTNAME weggelassen (nichts Erfundenes)" test "$(grep -c '^LEITSTAND_HOSTNAME' "$z/.env")" -eq 0 -a "$(grep -c '^LEITSTAND_OS=' "$z/.env")" -eq 1

pruefe "Keine .env: Fehler mit klarem Text, es wird keine angelegt" test "$(ld_env_schreiben "$TMP/gibt-es-nicht.env"; echo "$?:$LD_FEHLER_TEXT")" = "1:Die .env wurde nicht gefunden: $TMP/gibt-es-nicht.env" -a ! -e "$TMP/gibt-es-nicht.env"

# Schreibfehler: die .env bleibt heil, keine temporäre Datei
z="$(neues_ziel "$BASIS")"; setze_werte
mv() { return 1; }
ld_env_schreiben "$z/.env"; rc=$?
unset -f mv
pruefe "Austausch scheitert (mv): Fehler gemeldet, .env unverändert, keine temporäre Datei" test "$rc" -eq 1 -a -n "$LD_FEHLER_TEXT" && datei_gleich "$z/.env" "$BASIS" && test "$(ls -A "$z" | wc -l | tr -d ' ')" -eq 1
z="$(neues_ziel "$BASIS")"; setze_werte
ld_env_neu_echt="$(declare -f ld_env_neu)"
ld_env_neu() { return 1; }
ld_env_schreiben "$z/.env"; rc=$?
eval "$ld_env_neu_echt"
pruefe "awk scheitert: Fehler gemeldet, .env unverändert, keine temporäre Datei" test "$rc" -eq 1 && datei_gleich "$z/.env" "$BASIS" && test "$(ls -A "$z" | wc -l | tr -d ' ')" -eq 1
# Sicherheitsnetz: erzeugt der Bearbeiter etwas Falsches, wird NICHTS geschrieben
z="$(neues_ziel "$BASIS")"; setze_werte
ld_env_neu() { sed 's/geheim-nie-aendern/anders/' "$1"; }
ld_env_schreiben "$z/.env"; rc=$?
eval "$ld_env_neu_echt"
pruefe "Sicherheitsnetz: würde sich eine andere Zeile ändern (MASTER_PASSPHRASE), wird nichts geschrieben" test "$rc" -eq 1 -a "$(enthaelt "$LD_FEHLER_TEXT" NICHTS && echo ja)" = ja && datei_gleich "$z/.env" "$BASIS"
# Rechte: 600 (wo das Dateisystem Rechte kennt)
z="$(neues_ziel "$BASIS")"; chmod 644 "$z/.env"; setze_werte
touch "$TMP/rechte-probe" && chmod 600 "$TMP/rechte-probe" && RECHTE_OK="$(stat -c %a "$TMP/rechte-probe" 2>/dev/null)"
if [ "${RECHTE_OK:-}" = "600" ]; then
  ld_env_schreiben "$z/.env"
  pruefe "Die .env hat danach Rechte 600 (wie die frisch erzeugte)" test "$(stat -c %a "$z/.env")" = "600"
else
  pruefe "Rechte 600 (Dateisystem kennt keine Unix-Rechte — übersprungen)" true
fi

# Zustand vorher/nachher
z="$(neues_ziel "$BASIS")"; setze_werte
pruefe "ld_env_wert: fehlender Schlüssel → Rückgabe 1" test "$(ld_env_wert "$z/.env" LEITSTAND_URL >/dev/null 2>&1; echo $?)" -eq 1
pruefe "ld_env_wert: letzter Wert gewinnt, Anführungszeichen entfernt" test "$(printf 'LEITSTAND_URL=a\nLEITSTAND_URL="b"\n' > "$z/w"; ld_env_wert "$z/w" LEITSTAND_URL)" = "b"

# ═════════════════════════════════════════════════════════════════════════════
gruppe "4. ld_ausfuehren (voller Ablauf in einem temporären Ziel)"
# ═════════════════════════════════════════════════════════════════════════════
konfig_schreiben ld.json "$JSON_OK"
z="$(neues_ziel "$BASIS")"
OUT="$(FAKE_HOSTNAME='Kassa-PC 1' ld_ausfuehren "$TMP/ld.json" "$z" 0 linux 2>&1)"; RC=$?
pruefe "Voller Lauf: liefert immer 0 und meldet den Eintrag" test "$RC" -eq 0 -a "$(enthaelt "$OUT" 'in der .env eingetragen (neu)' && echo ja)" = ja
pruefe "Voller Lauf: .env hat URL, Token, Rechnername (bereinigt) und Betriebssystem" test "$(ld_env_wert "$z/.env" LEITSTAND_URL)" = "$URL" -a "$(ld_env_wert "$z/.env" LEITSTAND_TOKEN)" = "$TOKEN" -a "$(ld_env_wert "$z/.env" LEITSTAND_HOSTNAME)" = "Kassa-PC1" -a "$(ld_env_wert "$z/.env" LEITSTAND_OS)" = "linux"
pruefe "Voller Lauf: das Token steht in KEINER Ausgabe" test "$(enthaelt_nicht "$OUT" "$TOKEN" && echo ja)" = ja
pruefe "Voller Lauf: nennt Host und Kontrollweg, nicht die ganze Adresse" test "$(enthaelt "$OUT" leitstand.example.at && enthaelt "$OUT" 'Testmeldung senden' && enthaelt_nicht "$OUT" 'api/v1' && echo ja)" = ja
pruefe "Voller Lauf: alle übrigen Zeilen der .env unverändert" test "$(ld_env_ohne_leitstand "$z/.env")" = "$(printf '%s' "$BASIS" | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}')"
OUT="$(ld_ausfuehren "$TMP/ld.json" "$z" 0 linux 2>&1)"
pruefe "Zweiter Lauf: „schon so eingetragen\", Token nirgends"       test "$(enthaelt "$OUT" 'schon so eingetragen' && enthaelt_nicht "$OUT" "$TOKEN" && echo ja)" = ja
konfig_schreiben ld2.json "{ \"url\": \"$URL\", \"token\": \"$TOKEN2\" }"
OUT="$(FAKE_HOSTNAME=ANDERER-NAME ld_ausfuehren "$TMP/ld2.json" "$z" 0 linux 2>&1)"
pruefe "Neues Token: ersetzt das alte (aktualisiert), alter Rechnername bleibt, kein Token in der Ausgabe" test "$(ld_env_wert "$z/.env" LEITSTAND_TOKEN)" = "$TOKEN2" -a "$(ld_env_wert "$z/.env" LEITSTAND_HOSTNAME)" = "Kassa-PC1" -a "$(enthaelt "$OUT" aktualisiert && enthaelt_nicht "$OUT" "$TOKEN" && enthaelt_nicht "$OUT" "$TOKEN2" && echo ja)" = ja
pruefe "Neues Token: das alte steht nicht mehr in der .env" test "$(grep -c "$TOKEN\$" "$z/.env")" -eq 0
z="$(neues_ziel "$BASIS")"; ld_ausfuehren "$TMP/ld.json" "$z" 0 macos >/dev/null 2>&1
pruefe "macOS: Betriebssystem „andere\""                test "$(ld_env_wert "$z/.env" LEITSTAND_OS)" = "andere"
z="$(neues_ziel "$BASIS")"; FAKE_HOSTNAME='"§%' ld_ausfuehren "$TMP/ld.json" "$z" 0 linux >/dev/null 2>&1
pruefe "Rechnername ohne verwertbare Zeichen: LEITSTAND_HOSTNAME fehlt" test "$(grep -c '^LEITSTAND_HOSTNAME' "$z/.env")" -eq 0

# Trockenlauf
z="$(neues_ziel "$BASIS")"
OUT="$(ld_ausfuehren "$TMP/ld.json" "$z" 1 linux 2>&1)"; RC=$?
pruefe "Trockenlauf: Plan sichtbar (Token maskiert), .env BYTE-GLEICH, Rückgabe 0" test "$RC" -eq 0 -a "$(enthaelt "$OUT" 'LEITSTAND_TOKEN=***' && enthaelt "$OUT" leitstand.example.at && echo ja)" = ja && datei_gleich "$z/.env" "$BASIS"
pruefe "Trockenlauf: das Token steht in KEINER Ausgabe" test "$(enthaelt_nicht "$OUT" "$TOKEN" && echo ja)" = ja
z="$(neues_ziel "")"; OUT="$(ld_ausfuehren "$TMP/ld.json" "$z" 1 linux 2>&1)"
pruefe "Trockenlauf ohne vorhandene .env (Code noch nicht installiert): Plan trotzdem, legt nichts an" test "$(enthaelt "$OUT" 'entsteht erst bei der Installation' && echo ja)" = ja -a ! -e "$z/.env"
z="$(neues_ziel "$BASIS")"; ld_ausfuehren "$TMP/ld.json" "$z" 0 linux >/dev/null 2>&1
OUT="$(ld_ausfuehren "$TMP/ld.json" "$z" 1 linux 2>&1)"
pruefe "Trockenlauf bei schon eingetragener .env: „unverändert lassen\" / „behalten\"" test "$(enthaelt "$OUT" 'unverändert lassen' && enthaelt "$OUT" behalten && echo ja)" = ja

# Fehlerfälle: nie scheitern (Rückgabe 0), nie das Token ausgeben
z="$(neues_ziel "$BASIS")"; konfig_schreiben ldx.json "{ \"url\": \"$URL\", \"token\": \"kurz\" }"
OUT="$(ld_ausfuehren "$TMP/ldx.json" "$z" 0 linux 2>&1)"; RC=$?
pruefe "Ungültiges Token: Rückgabe 0, Fehler + „Kassa wird trotzdem installiert\", .env unberührt" test "$RC" -eq 0 -a "$(enthaelt "$OUT" 'trotzdem installiert' && echo ja)" = ja && datei_gleich "$z/.env" "$BASIS"
konfig_schreiben ldy.json "{ \"url\": \"$URL\", \"token\": \"ERSETZEN-DURCH-DAS-TOKEN-DIESER-BOX\" }"
OUT="$(ld_ausfuehren "$TMP/ldy.json" "$z" 0 linux 2>&1)"
pruefe "Platzhalter nicht ersetzt: Fehler, .env unberührt" test "$(enthaelt "$OUT" Platzhalter && echo ja)" = ja && datei_gleich "$z/.env" "$BASIS"
konfig_schreiben ldz.json "{ \"token\": \"$TOKEN\" \"url\": \"x\" }"
OUT="$(ld_ausfuehren "$TMP/ldz.json" "$z" 0 linux 2>&1)"
pruefe "Kaputtes JSON: kein Token in der Ausgabe"      test "$(enthaelt_nicht "$OUT" "$TOKEN" && enthaelt "$OUT" 'kein gültiges JSON' && echo ja)" = ja
OUT="$(ld_ausfuehren "$TMP/gibt-es-nicht.json" "$z" 0 linux 2>&1)"; RC=$?
pruefe "Konfiguration fehlt: Rückgabe 0, Hinweis"      test "$RC" -eq 0 -a "$(enthaelt "$OUT" 'nicht gefunden' && echo ja)" = ja
z="$(neues_ziel "")"; OUT="$(ld_ausfuehren "$TMP/ld.json" "$z" 0 linux 2>&1)"; RC=$?
pruefe "Keine .env im Ziel: Rückgabe 0, Fehler + Hinweis, Token nirgends" test "$RC" -eq 0 -a "$(enthaelt "$OUT" 'trotzdem installiert' && enthaelt_nicht "$OUT" "$TOKEN" && echo ja)" = ja

# ═════════════════════════════════════════════════════════════════════════════
gruppe "5. install.sh (Trockenlauf als eigener Prozess)"
# ═════════════════════════════════════════════════════════════════════════════
cat > "$TMP/fw.json" <<EOF
{ "anbieter": "teamviewer", "msiPfad": "teamviewer-host_amd64.deb", "assignmentId": "0001DUMMYASSIGNMENTIDabcdefghijklmnopqrstuvwxyz0123456789-ZZZZ", "aliasVorlage": "Kassa {Name}" }
EOF
echo dummy > "$TMP/teamviewer-host_amd64.deb"
mkdir -p "$TMP/lauf"; cp "$TMP/ld.json" "$TMP/lauf/leitstand.json"; : > "$LOG"
OUT="$(cd "$TMP/lauf" && KASSA_DIR="$TMP/trocken-ziel" KASSA_TROCKENLAUF=1 bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh KASSA_TROCKENLAUF=1 (nur leitstand.json): Exit-Code 0"       test "$RC" -eq 0
pruefe "install.sh Trockenlauf: Plan sichtbar (Host, Token maskiert)"          test "$(enthaelt "$OUT" leitstand.example.at && enthaelt "$OUT" 'LEITSTAND_TOKEN=***' && echo ja)" = ja
pruefe "install.sh Trockenlauf: das Token steht in KEINER Ausgabe"             test "$(enthaelt_nicht "$OUT" "$TOKEN" && echo ja)" = ja
pruefe "install.sh Trockenlauf: tut nichts (kein Docker, kein Download, kein Zielordner, keine Fernwartung)" test "$(enthaelt_nicht "$OUT" 'Docker installieren' && enthaelt_nicht "$OUT" 'Lade aktuellen Quellcode' && enthaelt_nicht "$OUT" TeamViewer && echo ja)" = ja -a ! -s "$LOG" -a ! -e "$TMP/trocken-ziel"

mkdir -p "$TMP/lauf-beide"; cp "$TMP/ld.json" "$TMP/lauf-beide/leitstand.json"; cp "$TMP/fw.json" "$TMP/lauf-beide/fernwartung.json"; cp "$TMP/teamviewer-host_amd64.deb" "$TMP/lauf-beide/"
OUT="$(cd "$TMP/lauf-beide" && KASSA_TROCKENLAUF=1 KASSA_FERNWARTUNG_NAME=Testkasse bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh Trockenlauf mit BEIDEN Konfigurationen: Exit 0, beide Pläne"  test "$RC" -eq 0 -a "$(enthaelt "$OUT" Testkasse && enthaelt "$OUT" 'assignment --id ***' && enthaelt "$OUT" 'LEITSTAND_TOKEN=***' && echo ja)" = ja
pruefe "install.sh Trockenlauf mit beiden: keines der Geheimnisse in der Ausgabe" test "$(enthaelt_nicht "$OUT" "$TOKEN" && enthaelt_nicht "$OUT" 0001DUMMYASSIGNMENTID && echo ja)" = ja
mkdir -p "$TMP/lauf-fw"; cp "$TMP/fw.json" "$TMP/lauf-fw/fernwartung.json"; cp "$TMP/teamviewer-host_amd64.deb" "$TMP/lauf-fw/"
OUT="$(cd "$TMP/lauf-fw" && KASSA_TROCKENLAUF=1 KASSA_FERNWARTUNG_NAME=Testkasse bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh Trockenlauf nur mit fernwartung.json: wie bisher (kein Leitstand-Plan)" test "$RC" -eq 0 -a "$(enthaelt "$OUT" Testkasse && enthaelt_nicht "$OUT" LEITSTAND_ && echo ja)" = ja
mkdir -p "$TMP/lauf-schlecht"; printf '{ "url": "http://x.example.at/hb", "token": "%s" }' "$TOKEN" > "$TMP/lauf-schlecht/leitstand.json"
OUT="$(cd "$TMP/lauf-schlecht" && KASSA_TROCKENLAUF=1 bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh Trockenlauf mit fehlerhafter Konfiguration: Fehler, Token nirgends (Rückgabe 0 — der Installer bricht an dieser Stelle nie ab)" test "$RC" -eq 0 -a "$(enthaelt "$OUT" 'https://' && enthaelt_nicht "$OUT" "$TOKEN" && echo ja)" = ja
mkdir -p "$TMP/lauf-leer"
OUT="$(cd "$TMP/lauf-leer" && KASSA_TROCKENLAUF=1 bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh Trockenlauf ohne jede Konfiguration: Abbruch (Exit 1), nennt beide Dateien" test "$RC" -eq 1 -a "$(enthaelt "$OUT" fernwartung.json && enthaelt "$OUT" leitstand.json && echo ja)" = ja
OUT="$(cd "$TMP/lauf-leer" && KASSA_TROCKENLAUF=1 KASSA_LEITSTAND_KONFIG="$TMP/gibt-es-nicht.json" bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh Trockenlauf mit fehlender Konfigurationsdatei: klare Meldung" test "$(enthaelt "$OUT" 'nicht gefunden' && echo ja)" = ja

# ═════════════════════════════════════════════════════════════════════════════
gruppe "5b. install.sh normaler Lauf bis zum Docker-Schritt"
# ═════════════════════════════════════════════════════════════════════════════
# winziger Quellcode-Tarball für den Download-Schritt des Installers (mit und ohne Bibliothek)
mkdir -p "$TMP/quelle/kassa-master/ops"
printf 'POSTGRES_PASSWORD=x\nMASTER_PASSPHRASE=geheim-aus-example\nJWT_SECRET=x\nFRONTEND_PORT=80\n# LEITSTAND_URL=\n' > "$TMP/quelle/kassa-master/.env.example"
cp "$HIER/leitstand.sh" "$TMP/quelle/kassa-master/ops/leitstand.sh"
( cd "$TMP/quelle" && tar -czf "$TMP/kassa-master.tar.gz" kassa-master )

mkdir -p "$TMP/lauf2"; cp "$TMP/ld.json" "$TMP/lauf2/leitstand.json"; : > "$LOG"
OUT="$(cd "$TMP/lauf2" && KASSA_DIR="$TMP/ziel1" KASSA_OHNE_DOCKER=1 bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh mit leitstand.json und KASSA_OHNE_DOCKER=1: läuft bis zum Ende, .env erzeugt" test "$RC" -eq 0 -a -f "$TMP/ziel1/.env"
pruefe "install.sh: LEITSTAND_URL/TOKEN/HOSTNAME/OS stehen in der .env" test "$(ld_env_wert "$TMP/ziel1/.env" LEITSTAND_URL)" = "$URL" -a "$(ld_env_wert "$TMP/ziel1/.env" LEITSTAND_TOKEN)" = "$TOKEN" -a "$(ld_env_wert "$TMP/ziel1/.env" LEITSTAND_OS)" = "linux" -a -n "$(ld_env_wert "$TMP/ziel1/.env" LEITSTAND_HOSTNAME)"
pruefe "install.sh: das Token steht in KEINER Ausgabe, der Eintrag wird gemeldet" test "$(enthaelt_nicht "$OUT" "$TOKEN" && enthaelt "$OUT" 'in der .env eingetragen' && echo ja)" = ja
pruefe "install.sh: die übrigen Zeilen der frisch erzeugten .env (Secrets) sind unverändert" test "$(grep -c '^MASTER_PASSPHRASE=' "$TMP/ziel1/.env")" -eq 1 -a "$(grep '^MASTER_PASSPHRASE=' "$TMP/ziel1/.env" | cut -d= -f2 | tr -d '\r')" != "geheim-aus-example"
pruefe "install.sh: kein Docker-Aufruf bei KASSA_OHNE_DOCKER=1" test "$(log_zeilen '^docker')" -eq 0

# Update-Lauf ohne leitstand.json: bereits eingetragene Werte bleiben, nichts wird entfernt
mkdir -p "$TMP/lauf3"; : > "$LOG"
SUMME_VORHER="$(cksum < "$TMP/ziel1/.env")"
OUT="$(cd "$TMP/lauf3" && KASSA_DIR="$TMP/ziel1" KASSA_OHNE_DOCKER=1 bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh Update OHNE leitstand.json: Exit 0, die .env ist unverändert (Leitstand-Zeilen bleiben)" test "$RC" -eq 0 -a "$(cksum < "$TMP/ziel1/.env")" = "$SUMME_VORHER" -a "$(ld_env_wert "$TMP/ziel1/.env" LEITSTAND_TOKEN)" = "$TOKEN"
# … mit derselben leitstand.json noch einmal: unverändert
OUT="$(cd "$TMP/lauf2" && KASSA_DIR="$TMP/ziel1" KASSA_OHNE_DOCKER=1 bash "$HIER/install.sh" 2>&1)"
pruefe "install.sh Wiederholungslauf mit derselben Datei: „schon so eingetragen\", .env unverändert" test "$(enthaelt "$OUT" 'schon so eingetragen' && echo ja)" = ja -a "$(cksum < "$TMP/ziel1/.env")" = "$SUMME_VORHER"
# … mit neuem Token: ersetzt
mkdir -p "$TMP/lauf4"; cp "$TMP/ld2.json" "$TMP/lauf4/leitstand.json"
OUT="$(cd "$TMP/lauf4" && KASSA_DIR="$TMP/ziel1" KASSA_OHNE_DOCKER=1 bash "$HIER/install.sh" 2>&1)"
pruefe "install.sh mit neuem Token: ersetzt das alte, keines der Tokens in der Ausgabe" test "$(ld_env_wert "$TMP/ziel1/.env" LEITSTAND_TOKEN)" = "$TOKEN2" -a "$(enthaelt_nicht "$OUT" "$TOKEN" && enthaelt_nicht "$OUT" "$TOKEN2" && echo ja)" = ja

# Schalter
OUT="$(cd "$TMP/lauf2" && KASSA_DIR="$TMP/ziel2" KASSA_OHNE_DOCKER=1 KASSA_OHNE_LEITSTAND=1 bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh mit KASSA_OHNE_LEITSTAND=1: überspringt den Schritt trotz Konfiguration" test "$RC" -eq 0 -a "$(grep -c '^LEITSTAND_URL=' "$TMP/ziel2/.env")" -eq 0 -a "$(enthaelt_nicht "$OUT" 'keine leitstand.json' && echo ja)" = ja
OUT="$(cd "$TMP/lauf-leer" && KASSA_DIR="$TMP/ziel3" KASSA_OHNE_DOCKER=1 KASSA_LEITSTAND=1 bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh mit KASSA_LEITSTAND=1 ohne Datei: läuft weiter (Exit 0), meldet „nicht gefunden\"" test "$RC" -eq 0 -a "$(enthaelt "$OUT" 'nicht gefunden' && echo ja)" = ja -a "$(grep -c '^LEITSTAND_URL=' "$TMP/ziel3/.env")" -eq 0
OUT="$(cd "$TMP/lauf-leer" && KASSA_DIR="$TMP/ziel4" bash "$HIER/install.sh" 2>&1)"
pruefe "install.sh ohne Konfiguration (normaler Lauf): nur die Hinweiszeile" test "$(enthaelt "$OUT" 'keine leitstand.json gefunden' && echo ja)" = ja
OUT="$(cd "$TMP/lauf-leer" && KASSA_DIR="$TMP/ziel4b" KASSA_OHNE_DOCKER=1 bash "$HIER/install.sh" 2>&1)"
pruefe "install.sh ohne Konfiguration im Testlauf (KASSA_OHNE_DOCKER=1): still, nichts in der .env" test "$(enthaelt_nicht "$OUT" 'keine leitstand.json' && echo ja)" = ja -a "$(grep -c '^LEITSTAND_URL=' "$TMP/ziel4b/.env")" -eq 0
OUT="$(cd "$TMP/lauf-schlecht" && KASSA_DIR="$TMP/ziel5" KASSA_OHNE_DOCKER=1 bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh mit fehlerhafter leitstand.json: Fehler gemeldet, Installation läuft weiter (Exit 0), Token nirgends" test "$RC" -eq 0 -a -f "$TMP/ziel5/.env" -a "$(enthaelt "$OUT" 'trotzdem installiert' && enthaelt_nicht "$OUT" "$TOKEN" && echo ja)" = ja

# Bibliothek: nicht neben dem Skript, aber im gespiegelten Code ($KASSA_DIR/ops) bzw. von GitHub
mkdir -p "$TMP/skripte"; cp "$HIER/install.sh" "$TMP/skripte/"
OUT="$(cd "$TMP/lauf2" && KASSA_DIR="$TMP/ziel6" KASSA_OHNE_DOCKER=1 bash "$TMP/skripte/install.sh" 2>&1)"
pruefe "install.sh ohne Bibliothek neben dem Skript: nimmt die aus dem gespiegelten Code (KASSA_DIR/ops)" test "$(ld_env_wert "$TMP/ziel6/.env" LEITSTAND_URL)" = "$URL"
# Tarball OHNE Bibliothek → Download von GitHub (raw)
mkdir -p "$TMP/quelle2/kassa-master/ops"; cp "$TMP/quelle/kassa-master/.env.example" "$TMP/quelle2/kassa-master/"
( cd "$TMP/quelle2" && tar -czf "$TMP/kassa-master-ohne.tar.gz" kassa-master )
: > "$LOG"
OUT="$(cd "$TMP/lauf2" && TARBALL="$TMP/kassa-master-ohne.tar.gz" KASSA_DIR="$TMP/ziel7" KASSA_OHNE_DOCKER=1 bash "$TMP/skripte/install.sh" 2>&1)"
pruefe "install.sh ohne Bibliothek überall: lädt sie von GitHub (raw) und trägt ein" test "$(ld_env_wert "$TMP/ziel7/.env" LEITSTAND_URL)" = "$URL" -a "$(log_zeilen 'curl.*ops/leitstand.sh')" -eq 1

# Voller Lauf mit Docker-Attrappe: die .env enthält den Leitstand schon, wenn „docker compose up" startet
rm -f "$TMP/env-vor-up"; : > "$LOG"
OUT="$(cd "$TMP/lauf2" && KASSA_DIR="$TMP/ziel8" bash "$HIER/install.sh" 2>&1)"; RC=$?
pruefe "install.sh voller Lauf (Docker-Attrappe): Exit 0, „compose up\" lief" test "$RC" -eq 0 -a "$(log_zeilen '^docker compose up')" -eq 1
pruefe "install.sh voller Lauf: der Leitstand steht VOR „docker compose up\" in der .env (Compose liest sie beim Start)" test "$(cat "$TMP/env-vor-up" 2>/dev/null)" = "ja"
pruefe "install.sh voller Lauf: das Token steht in keiner Ausgabe" test "$(enthaelt_nicht "$OUT" "$TOKEN" && echo ja)" = ja

# Schon eingerichtete Box, Update mit neuer leitstand.json: ältere .env bleibt (Secrets), nur die Leitstand-Zeilen ändern sich
mkdir -p "$TMP/ziel9"
printf 'POSTGRES_PASSWORD=altes-pw\nMASTER_PASSPHRASE=NIE-AENDERN-0123456789\nJWT_SECRET=altes-jwt\nFRONTEND_PORT=8080\n' > "$TMP/ziel9/.env"
OUT="$(cd "$TMP/lauf2" && KASSA_DIR="$TMP/ziel9" KASSA_OHNE_DOCKER=1 bash "$HIER/install.sh" 2>&1)"
pruefe "install.sh bei bestehender .env: Secrets (MASTER_PASSPHRASE …) bleiben unverändert, Leitstand ergänzt" test "$(ld_env_wert "$TMP/ziel9/.env" MASTER_PASSPHRASE)" = "NIE-AENDERN-0123456789" -a "$(ld_env_wert "$TMP/ziel9/.env" POSTGRES_PASSWORD)" = "altes-pw" -a "$(ld_env_wert "$TMP/ziel9/.env" FRONTEND_PORT)" = "8080" -a "$(ld_env_wert "$TMP/ziel9/.env" LEITSTAND_URL)" = "$URL"

printf '\n'
if [ "$FEHL" -eq 0 ]; then printf 'ALLE %d TESTS BESTANDEN\n' "$ANZAHL"; exit 0; fi
printf '%d von %d TESTS FEHLGESCHLAGEN\n' "$FEHL" "$ANZAHL"; exit 1
