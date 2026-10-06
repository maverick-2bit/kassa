#!/usr/bin/env bash
#
# Kassa POS — Leitstand (Linux/macOS): Status-Meldung der Box einrichten.
#
# Bibliothek: nur Funktionen, KEINE Nebenwirkung beim Laden. Wird von install.sh
# geladen ("source") und kann für Tests direkt gesourct werden.
#
# Pendant zu ops/leitstand.ps1 (Windows). Der Schritt
#   1. liest + prüft leitstand.json  { "url": "https://…/api/v1/heartbeat", "token": "…" }
#      (NIE im Repo; das Token ist ein Geheimnis),
#   2. schreibt LEITSTAND_URL und LEITSTAND_TOKEN in die .env der Box — die Kassa im Container
#      braucht das Token zum Senden —, dazu den Rechnernamen und das Betriebssystem
#      (LEITSTAND_HOSTNAME / LEITSTAND_OS: im Container nicht ermittelbar).
# Danach meldet die Kassa alle ~60 s ihren technischen Zustand an den Leitstand (ausgehend per
# HTTPS; Einstellungen → System → Leitstand zeigt den Zustand und sendet eine Testmeldung).
#
# Sicherheit: Das Token erscheint in KEINER Ausgabe (jede Meldung läuft durch ld_maskiere,
# Fehlermeldungen nennen nur Feldnamen) und nie auf einer Kommandozeile (die .env wird mit awk
# bearbeitet, die Werte gehen über die Umgebung statt über Argumente). Die .env wird nur atomar
# ersetzt (temporäre Datei + mv), Rechte 600, und vor dem Ersetzen wird geprüft, dass sich an
# allen übrigen Zeilen (MASTER_PASSPHRASE, JWT_SECRET, Datenbankpasswort …) nichts geändert hat.
# Ohne leitstand.json passiert nichts; vorhandene LEITSTAND_*-Werte der .env bleiben dann
# unangetastet. Fehler in diesem Schritt dürfen die Kassa-Installation nie abbrechen —
# ld_ausfuehren liefert immer 0 zurück und meldet Probleme als Warnung.
#
# Bedingungen: bash, awk; für die Konfiguration python3 oder jq.

# Geheimnisse, die in keiner Ausgabe vorkommen dürfen
LD_GEHEIMNISSE=()
LD_BEKANNTE_FELDER=" url token "
LD_ENV_KOPF='# --- Leitstand (vom Installer eingetragen, siehe ops/DEPLOYMENT.md) ---'

# ── Ausgabe (immer maskiert) ────────────────────────────────────────────────
ld_maskiere() {
  local t="$*" g
  for g in ${LD_GEHEIMNISSE[@]+"${LD_GEHEIMNISSE[@]}"}; do
    [ "${#g}" -ge 4 ] && t="${t//"$g"/***}"
  done
  # Sicherheitsnetz: LEITSTAND_TOKEN=…, "token": "…", Bearer … — auch wenn der Wert nicht in der Liste steht
  printf '%s' "$t" | sed -E \
    -e 's/(LEITSTAND_TOKEN[[:space:]]*=[[:space:]]*)[^[:space:]]+/\1***/g' \
    -e 's/("token"[[:space:]]*:[[:space:]]*")[^"]*(")/\1***\2/g' \
    -e 's/(Bearer[[:space:]]+)[A-Za-z0-9._~+\/=:-]+/\1***/g'
}
ld_ausgabe() { # $1 = Farbe, $2... = Text
  local farbe="$1"; shift
  printf '%s%s%s\n' "${farbe}" "$(ld_maskiere "$*")" "${C_0:-}"
}
ld_schritt()  { printf '\n%s▶ %s%s\n' "${C_C:-}" "$(ld_maskiere "$*")" "${C_0:-}"; }
ld_ok()       { ld_ausgabe "${C_G:-}" "✓ $*"; }
ld_hinweis()  { ld_ausgabe "${C_Y:-}" "… $*"; }
ld_warnung()  { ld_ausgabe "${C_Y:-}" "! WARNUNG: $*"; }
ld_fehler()   { ld_ausgabe "${C_R:-}" "✗ $*" 1>&2; }
ld_zeile()    { printf '   %s\n' "$(ld_maskiere "$*")"; }

# ── Kleine reine Funktionen ───────────────────────────────────────────────────
# Rechnername für LEITSTAND_HOSTNAME: Buchstaben, Ziffern, Punkt, Unterstrich, Bindestrich; höchstens 63 Zeichen
ld_rechnername() { # $1 = Name
  local t
  t="$(printf '%s' "${1:-}" | tr -cd 'A-Za-z0-9._-')"
  printf '%s' "${t:0:63}"
}

# ── Konfiguration ────────────────────────────────────────────────────────────
LD_FEHLER=(); LD_WARNUNGEN=()
LD_URL=""; LD_URL_HOST=""; LD_TOKEN=""; LD_KONFIG_DIR="."

# Liest leitstand.json (python3 oder jq) als Zeilen "feld<TAB>wert"
ld_json_zeilen() { # $1 = Datei
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$1" <<'PY'
import json, sys
try:
    d = json.load(open(sys.argv[1], encoding="utf-8-sig"))
    if not isinstance(d, dict): raise ValueError
except Exception:
    sys.exit(2)
for k, v in d.items():
    if isinstance(v, bool): v = "true" if v else "false"
    elif isinstance(v, (dict, list)): v = "<komplex>"
    elif v is None: v = ""
    print("%s\t%s" % (k, str(v).replace("\t", " ").replace("\n", " ").replace("\r", " ")))
PY
  elif command -v jq >/dev/null 2>&1; then
    jq -r 'if type=="object" then to_entries[] | "\(.key)\t\(.value|if type=="object" or type=="array" then "<komplex>" else tostring end|gsub("[\t\r\n]";" "))" else error("kein Objekt") end' "$1"
  else
    return 3
  fi
}

# Prüft + übernimmt die Konfiguration in LD_*-Variablen. Meldungen nennen nie Werte.
ld_konfig_lesen() { # $1 = Pfad
  LD_FEHLER=(); LD_WARNUNGEN=(); LD_GEHEIMNISSE=()
  local pfad="$1" zeilen rc=0 k v v_klein url="" token="" hat_url=0 hat_token=0
  local re_url='^https://[A-Za-z0-9._~:/?&=%+@,;!*()-]+$' re_token='^[A-Za-z0-9._~:+/=-]+$' rest
  LD_URL=""; LD_URL_HOST=""; LD_TOKEN=""
  LD_KONFIG_DIR="$(cd "$(dirname "$pfad")" 2>/dev/null && pwd || echo .)"
  if [ ! -f "$pfad" ]; then LD_FEHLER+=("Konfigurationsdatei nicht gefunden: $pfad"); return 1; fi
  zeilen="$(ld_json_zeilen "$pfad")" || rc=$?
  if [ "$rc" -eq 3 ]; then LD_FEHLER+=("Zum Lesen der leitstand.json wird python3 oder jq gebraucht (sudo apt-get install -y python3)."); return 1; fi
  if [ "$rc" -ne 0 ]; then LD_FEHLER+=("leitstand.json ist kein gültiges JSON-Objekt (Komma, Anführungszeichen, Klammer prüfen)."); return 1; fi

  while IFS=$'\t' read -r k v; do
    v="${v%$'\r'}"   # Python unter Windows schreibt CRLF
    v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"   # Leerzeichen am Rand abschneiden
    [ -n "$k" ] || continue
    case "$k" in _*) continue ;; esac
    case "$LD_BEKANNTE_FELDER" in
      *" $k "*) ;;
      *) LD_WARNUNGEN+=("Unbekanntes Feld '$k' wird ignoriert (Tippfehler?).") ;;
    esac
    # Platzhalter aus leitstand.example.json, die niemand ersetzt hat
    v_klein="$(printf '%s' "$v" | tr '[:upper:]' '[:lower:]')"
    case "$v_klein" in
      *ersetzen*|*beispiel-*)
        LD_FEHLER+=("Feld '$k' enthält noch den Platzhalter aus der Beispieldatei — durch den echten Wert ersetzen."); continue ;;
    esac
    case "$k" in
      url)
        hat_url=1
        if [ -z "$v" ]; then hat_url=0
        elif [[ "$v" != https://* && "$v" != HTTPS://* ]]; then LD_FEHLER+=("Feld 'url' muss mit https:// beginnen (unverschlüsselt wird nichts gesendet).")
        elif [ "${#v}" -gt 500 ] || ! [[ "$v" =~ $re_url ]]; then LD_FEHLER+=("Feld 'url' enthält unzulässige Zeichen oder ist zu lang.")
        else
          rest="${v#*://}"; rest="${rest%%[/?]*}"
          if [[ "$rest" == *@* ]]; then LD_FEHLER+=("Feld 'url' darf keine Zugangsdaten (benutzer:passwort@) enthalten.")
          elif [ -z "${rest%%:*}" ]; then LD_FEHLER+=("Feld 'url' ist keine gültige https-Adresse.")
          else url="$v"; LD_URL_HOST="${rest%%:*}"; fi
        fi ;;
      token)
        hat_token=1
        if [ -z "$v" ]; then hat_token=0
        else
          LD_GEHEIMNISSE+=("$v")      # nie ausgeben, auch wenn das Format nicht stimmt
          # (Länge getrennt prüfen: ERE-Intervalle über 255 lehnen manche regex-Bibliotheken ab)
          if [[ "$v" =~ $re_token ]] && [ "${#v}" -ge 8 ] && [ "${#v}" -le 512 ]; then token="$v"
          else LD_FEHLER+=("Feld 'token' hat ein unerwartetes Format (8–512 Zeichen aus Buchstaben, Ziffern und . _ ~ : + / = -)."); fi
        fi ;;
    esac
  done <<EOF
$zeilen
EOF

  [ "$hat_url" -eq 1 ]   || [[ " ${LD_FEHLER[*]-} " == *"Feld 'url'"* ]] || LD_FEHLER+=("Feld 'url' fehlt (Adresse der Status-Meldung, z. B. https://…/api/v1/heartbeat).")
  [ "$hat_token" -eq 1 ] || [[ " ${LD_FEHLER[*]-} " == *"Feld 'token'"* ]] || LD_FEHLER+=("Feld 'token' fehlt (das Token dieser Box im Leitstand).")
  LD_URL="$url"; LD_TOKEN="$token"
  [ "${#LD_FEHLER[@]}" -eq 0 ]
}

# ── .env bearbeiten ──────────────────────────────────────────────────────────
# Letzter Wert von $2 in der .env $1 (ohne umgebende Anführungszeichen). Rückgabe 1, wenn der Schlüssel fehlt.
ld_env_wert() { # $1 = Datei, $2 = Schlüssel
  [ -f "$1" ] || return 1
  awk -v k="$2" '
    { z = $0; sub(/\r$/, "", z) }
    z ~ ("^[ \t]*(export[ \t]+)?" k "[ \t]*=") {
      w = z; sub(/^[ \t]*(export[ \t]+)?[A-Z_]+[ \t]*=/, "", w)
      gsub(/^[ \t]+/, "", w); gsub(/[ \t]+$/, "", w)
      if (length(w) >= 2 && ((substr(w, 1, 1) == "\"" && substr(w, length(w), 1) == "\"") || (substr(w, 1, 1) == "\047" && substr(w, length(w), 1) == "\047"))) w = substr(w, 2, length(w) - 2)
      gefunden = 1; letzter = w
    }
    END { if (!gefunden) exit 1; print letzter }
  ' "$1"
}

# Schreibt den neuen Inhalt der .env nach stdout. Werte kommen über die Umgebung (LD_V_URL, LD_V_TOKEN,
# LD_V_HOSTNAME [nur wenn fehlt], LD_V_OS) — nie als Argument, damit das Token in keiner Prozessliste steht.
ld_env_neu() { # $1 = .env
  awk -v kopf="$LD_ENV_KOPF" '
    function ist(z, k) { return (z ~ ("^[ \t]*(export[ \t]+)?" k "[ \t]*=")) }
    BEGIN {
      n = split("LEITSTAND_URL LEITSTAND_TOKEN LEITSTAND_HOSTNAME LEITSTAND_OS", schl, " ")
      wert["LEITSTAND_URL"]      = ENVIRON["LD_V_URL"]
      wert["LEITSTAND_TOKEN"]    = ENVIRON["LD_V_TOKEN"]
      wert["LEITSTAND_HOSTNAME"] = ENVIRON["LD_V_HOSTNAME"]
      wert["LEITSTAND_OS"]       = ENVIRON["LD_V_OS"]
      nurFehlt["LEITSTAND_HOSTNAME"] = 1
      for (i = 1; i <= n; i++) aktiv[schl[i]] = (wert[schl[i]] != "")   # ohne Wert wird der Schlüssel nicht verwaltet
    }
    {
      z = $0; cr = ""
      if (sub(/\r$/, "", z)) { cr = "\r"; hauptCr = "\r" }
      zeile = $0
      for (i = 1; i <= n; i++) {
        k = schl[i]
        if (!aktiv[k] || !ist(z, k)) continue
        gefunden[k] = 1
        if (!(k in nurFehlt)) {
          w = z; sub(/^[ \t]*(export[ \t]+)?[A-Z_]+[ \t]*=/, "", w)
          gsub(/^[ \t]+/, "", w); gsub(/[ \t]+$/, "", w)
          if (length(w) >= 2 && ((substr(w, 1, 1) == "\"" && substr(w, length(w), 1) == "\"") || (substr(w, 1, 1) == "\047" && substr(w, length(w), 1) == "\047"))) w = substr(w, 2, length(w) - 2)
          if ((w "") != (wert[k] "")) zeile = k "=" wert[k] cr
        }
        break
      }
      print zeile
      letzte = z
      if (z == kopf) kopfda = 1
    }
    END {
      fehlt = 0
      for (i = 1; i <= n; i++) if (aktiv[schl[i]] && !gefunden[schl[i]]) fehlt = 1
      if (!fehlt) exit
      if (NR > 0 && letzte != "") print "" hauptCr
      if (!kopfda) print kopf hauptCr
      for (i = 1; i <= n; i++) if (aktiv[schl[i]] && !gefunden[schl[i]]) print schl[i] "=" wert[schl[i]] hauptCr
    }
  ' "$1"
}

# Die .env ohne die vom Schritt verwalteten Zeilen (ohne CR, ohne Leerzeilen am Ende) — zum Vergleich vorher/nachher
ld_env_ohne_leitstand() { # $1 = Datei
  sed -E 's/\r$//' "$1" \
    | grep -v -E '^[[:space:]]*(export[[:space:]]+)?LEITSTAND_(URL|TOKEN|HOSTNAME|OS)[[:space:]]*=' \
    | grep -v -x -F -e "$LD_ENV_KOPF" \
    | awk '{ a[NR] = $0 } END { n = NR; while (n > 0 && a[n] == "") n--; for (i = 1; i <= n; i++) print a[i] }'
}

# Trägt die Werte (LD_URL, LD_TOKEN, LD_HOSTNAME, LD_OS) in die .env ein.
# Rückgabe: 0 = geschrieben, 10 = nichts zu ändern (Datei bleibt unberührt), 1 = Fehler (Text in LD_FEHLER_TEXT)
LD_FEHLER_TEXT=""
ld_env_schreiben() { # $1 = .env
  local envf="$1" tmp
  LD_FEHLER_TEXT=""
  if [ ! -f "$envf" ]; then LD_FEHLER_TEXT="Die .env wurde nicht gefunden: $envf"; return 1; fi
  tmp="$(mktemp "$envf.leitstand.XXXXXX" 2>/dev/null)" || { LD_FEHLER_TEXT="Keine temporäre Datei neben der .env anlegbar (Schreibrechte?)."; return 1; }
  chmod 600 "$tmp" 2>/dev/null || true
  if ! LD_V_URL="$LD_URL" LD_V_TOKEN="$LD_TOKEN" LD_V_HOSTNAME="$LD_HOSTNAME" LD_V_OS="$LD_OS" ld_env_neu "$envf" > "$tmp" 2>/dev/null; then
    rm -f "$tmp"; LD_FEHLER_TEXT="Die neue .env konnte nicht erzeugt werden — die bestehende .env blieb unverändert."; return 1
  fi
  if cmp -s "$envf" "$tmp"; then rm -f "$tmp"; return 10; fi
  # Sicherheitsnetz: außer den Leitstand-Zeilen darf sich NICHTS ändern
  if [ "$(ld_env_ohne_leitstand "$envf")" != "$(ld_env_ohne_leitstand "$tmp")" ]; then
    rm -f "$tmp"; LD_FEHLER_TEXT="Interner Fehler: die .env würde sich an anderen Stellen ändern — es wurde NICHTS geschrieben."; return 1
  fi
  if ! mv -f "$tmp" "$envf" 2>/dev/null; then
    rm -f "$tmp"; LD_FEHLER_TEXT="Die .env konnte nicht ersetzt werden (Schreibrechte?)."; return 1
  fi
  chmod 600 "$envf" 2>/dev/null || true
  return 0
}

# ── Einstieg ────────────────────────────────────────────────────────────────
# ld_ausfuehren <konfig> <ziel-verzeichnis> <trockenlauf 0|1> [plattform linux|macos]
# Liefert IMMER 0 — der Kassa-Installer darf daran nie scheitern.
ld_ausfuehren() {
  local konfig="$1" ziel="$2" trocken="${3:-0}" plattform="${4:-linux}"
  local nachholen="Nachholen: Installer erneut ausführen (siehe ops/DEPLOYMENT.md, Abschnitt Leitstand)."
  local envf="$ziel/.env" f w rc s_url s_tok s_host name
  ld_schritt "Leitstand (Status-Meldung)$([ "$trocken" = "1" ] && printf ' — TROCKENLAUF, es wird nichts verändert')"

  if ! ld_konfig_lesen "$konfig"; then
    for f in ${LD_FEHLER[@]+"${LD_FEHLER[@]}"}; do ld_fehler "$f"; done
    ld_hinweis "Die Kassa wird trotzdem installiert. $nachholen"; return 0
  fi
  for w in ${LD_WARNUNGEN[@]+"${LD_WARNUNGEN[@]}"}; do ld_warnung "$w"; done

  name="$(hostname 2>/dev/null || true)"
  LD_HOSTNAME="$(ld_rechnername "$name")"
  case "$plattform" in linux) LD_OS="linux" ;; *) LD_OS="andere" ;; esac

  ld_zeile "Konfiguration:  $LD_KONFIG_DIR  (Token wird nie angezeigt)"
  ld_zeile "Leitstand:      $LD_URL_HOST"
  ld_zeile "Ziel:           $envf"

  # Was ist schon eingetragen? (nur Zustände — die Werte bleiben unausgegeben)
  zustand() { # $1 = Schlüssel, $2 = neuer Wert → neu | gleich | anders
    local alt
    if ! alt="$(ld_env_wert "$envf" "$1")"; then printf 'neu'; return; fi
    if [ "$alt" = "$2" ]; then printf 'gleich'; else printf 'anders'; fi
  }
  s_url="$(zustand LEITSTAND_URL "$LD_URL")"; s_tok="$(zustand LEITSTAND_TOKEN "$LD_TOKEN")"
  s_host="$(zustand LEITSTAND_HOSTNAME "$LD_HOSTNAME")"
  [ -n "$LD_HOSTNAME" ] || s_host="aus"

  if [ "$trocken" = "1" ]; then
    local n=0
    ld_zeile "Geplante Schritte:"
    plan() { n=$((n + 1)); ld_zeile "  $n. $*"; }
    case "$s_url" in neu) plan "in die .env eintragen: LEITSTAND_URL=$LD_URL_HOST/…" ;; gleich) plan "LEITSTAND_URL unverändert lassen" ;; *) plan "LEITSTAND_URL in der .env ersetzen" ;; esac
    case "$s_tok" in neu) plan "in die .env eintragen: LEITSTAND_TOKEN=***" ;; gleich) plan "LEITSTAND_TOKEN unverändert lassen" ;; *) plan "LEITSTAND_TOKEN in der .env ersetzen: ***" ;; esac
    case "$s_host" in neu) plan "in die .env eintragen: LEITSTAND_HOSTNAME=$LD_HOSTNAME" ;; aus) : ;; *) plan "LEITSTAND_HOSTNAME behalten (bleibt wie eingetragen)" ;; esac
    plan "LEITSTAND_OS=$LD_OS in der .env setzen"
    [ -f "$envf" ] || ld_zeile "     (die .env entsteht erst bei der Installation; hier wurde keine gefunden)"
    ld_zeile "  Die Kassa meldet danach alle ~60 s an den Leitstand (Einstellungen → System → Leitstand)."
    ld_ok "Trockenlauf beendet — es wurde nichts verändert."
    return 0
  fi

  rc=0
  ld_env_schreiben "$envf" || rc=$?
  case "$rc" in
    0)  if [ "$s_url" = "neu" ] && [ "$s_tok" = "neu" ]; then s="neu"; elif [ "$s_url" = "gleich" ] && [ "$s_tok" = "gleich" ]; then s="Rechnername/Betriebssystem ergänzt"; else s="aktualisiert"; fi
        ld_ok "Leitstand in der .env eingetragen ($s) — die Kassa meldet nach dem Start an $LD_URL_HOST"
        ld_hinweis "Kontrolle nach dem Start: Einstellungen → System → Leitstand → „Testmeldung senden\"." ;;
    10) ld_ok "Leitstand war schon so eingetragen — die .env bleibt unverändert"
        ld_hinweis "Kontrolle: Einstellungen → System → Leitstand → „Testmeldung senden\"." ;;
    *)  ld_fehler "$LD_FEHLER_TEXT"; ld_hinweis "Die Kassa wird trotzdem installiert. $nachholen" ;;
  esac
  return 0
}
