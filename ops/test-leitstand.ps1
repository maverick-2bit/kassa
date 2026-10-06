# =============================================================================
# Kassa POS — Tests für den Leitstand-Schritt (Status-Meldung der Box)
#
# Prüft OHNE etwas zu installieren oder an einer echten .env zu verändern:
#   - Konfiguration (leitstand.json): Prüfregeln, Platzhalter, kaputtes JSON, Token-/URL-Format
#   - .env-Bearbeitung: ergänzen, ersetzen, unverändert lassen, CRLF/LF, doppelte Zeilen,
#     „export", auskommentierte Zeilen — und dass sich an allen übrigen Zeilen NICHTS ändert
#   - dass das Token in KEINER Ausgabe vorkommt (Trockenlauf, Fehlerfälle, voller Lauf)
#   - Idempotenz (zweiter Lauf lässt die .env unberührt), Schreibfehler lassen die .env heil
#   - die Verzweigungen in install.ps1 / install-offline.ps1 und Kassa-Setup.cmd
#   - install.ps1 / install-offline.ps1 -Trockenlauf als eigener Prozess
#     (Windows PowerShell 5.1 und PowerShell 7)
#
# Aufruf:   powershell -NoProfile -ExecutionPolicy Bypass -File ops\test-leitstand.ps1
#           pwsh -NoProfile -File ops/test-leitstand.ps1
# Exit-Code 0 = alles bestanden, 1 = mindestens ein Test fehlgeschlagen.
#
# Alle Dateien entstehen in temporären Ordnern; die echte .env eines installierten PCs wird nie angefasst.
# =============================================================================

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }

# Erfundenes Token — daran wird geprüft, dass es nirgends ausgegeben wird
$TOKEN  = 'tok_Dummy-0123456789abcdefXYZ'
$TOKEN2 = 'tok_Zweites-9876543210zyxwvuTSR'
$URL    = 'https://leitstand.example.at/api/v1/heartbeat'

. (Join-Path $here 'leitstand.ps1')

# ---- Mini-Testrahmen --------------------------------------------------------
$script:Anzahl = 0
$script:Fehlschlaege = New-Object System.Collections.Generic.List[string]

# ACHTUNG: Die Bedingung läuft im Gültigkeitsbereich von Pruefe — Testvariablen dürfen deshalb
# nicht $text, $ok oder $grund heißen (PowerShell würde die lokalen Variablen von Pruefe lesen).
function Pruefe([string]$Beschreibung, [scriptblock]$Bedingung) {
  $script:Anzahl++
  $ok = $false
  $grund = ''
  try { $ok = [bool](& $Bedingung) } catch { $ok = $false; $grund = ' (Ausnahme: ' + $_.Exception.Message + ')' }
  if ($ok) { Write-Host ('  [ok]   ' + $Beschreibung) -ForegroundColor Green }
  else {
    Write-Host ('  [FAIL] ' + $Beschreibung + $grund) -ForegroundColor Red
    $script:Fehlschlaege.Add($Beschreibung)
  }
}
function Gruppe([string]$Titel) { Write-Host ("`n" + $Titel) -ForegroundColor Cyan }

function Fange-Ausgabe([scriptblock]$Block) {
  # Fängt alles ab, was in die Konsole (Write-Host & Co.) geschrieben wird
  $script:FangErgebnis = $null
  $text = (& { $script:FangErgebnis = (& $Block) } *>&1 | Out-String)
  return [pscustomobject]@{ Text = $text; Ergebnis = $script:FangErgebnis }
}

$aufraeumen = New-Object System.Collections.Generic.List[string]
function Neues-Tempverzeichnis {
  $d = Join-Path ([System.IO.Path]::GetTempPath()) ('kassa-ld-test-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $d -Force | Out-Null
  $aufraeumen.Add($d)
  return $d
}
function Schreibe-Text([string]$Pfad, [string]$Text, [bool]$Bom = $false) {
  [System.IO.File]::WriteAllText($Pfad, $Text, (New-Object System.Text.UTF8Encoding($Bom)))
}
function Lies-Text([string]$Pfad) { return [System.IO.File]::ReadAllText($Pfad, (New-Object System.Text.UTF8Encoding($false))) }
function Lies-Bytes([string]$Pfad) { return [System.IO.File]::ReadAllBytes($Pfad) }
function Gleiche-Bytes($a, $b) {
  if ($a.Length -ne $b.Length) { return $false }
  for ($i = 0; $i -lt $a.Length; $i++) { if ($a[$i] -ne $b[$i]) { return $false } }
  return $true
}
function Lies-Konfig([string]$Json, [string]$Verzeichnis = 'C:\konfig') {
  Pruefe-LeitstandKonfig -Roh ($Json | ConvertFrom-Json) -Verzeichnis $Verzeichnis
}
function Umg([hashtable]$Basis, [hashtable]$Ueber) {
  # Hashtables mischen (die rechte Seite gewinnt) — $a + $b wirft bei doppelten Schlüsseln
  $n = @{}
  foreach ($k in $Basis.Keys) { $n[$k] = $Basis[$k] }
  foreach ($k in $Ueber.Keys) { $n[$k] = $Ueber[$k] }
  return $n
}
function Werte([hashtable]$Ueber = @{}) {
  # Standardwerte für Baue-LeitstandEnvText
  $w = [ordered]@{
    'LEITSTAND_URL'      = @{ Wert = $URL;     NurWennFehlt = $false }
    'LEITSTAND_TOKEN'    = @{ Wert = $TOKEN;   NurWennFehlt = $false }
    'LEITSTAND_HOSTNAME' = @{ Wert = 'KASSA-PC'; NurWennFehlt = $true }
    'LEITSTAND_OS'       = @{ Wert = 'windows'; NurWennFehlt = $false }
  }
  foreach ($k in $Ueber.Keys) { $w[$k] = $Ueber[$k] }
  return $w
}
$KOPF = '# --- Leitstand (vom Installer eingetragen, siehe ops/DEPLOYMENT.md) ---'

# =============================================================================
Gruppe '1. Kleine reine Funktionen'
# =============================================================================

$script:LdGeheimnisse = @($TOKEN)
Pruefe 'Maskierung: bekanntes Token' { (Maskiere-LeitstandGeheimnisse "x $TOKEN y") -eq 'x *** y' }
$script:LdGeheimnisse = @()
Pruefe 'Maskierung: Sicherheitsnetz für LEITSTAND_TOKEN=… ohne bekannte Liste' { (Maskiere-LeitstandGeheimnisse 'LEITSTAND_TOKEN=geheim12345678') -eq 'LEITSTAND_TOKEN=***' }
Pruefe 'Maskierung: LEITSTAND_TOKEN="…" in Anführungszeichen' { (Maskiere-LeitstandGeheimnisse 'LEITSTAND_TOKEN="geheim 12345678"') -eq 'LEITSTAND_TOKEN=***' }
Pruefe 'Maskierung: "token": "…" (JSON-Auszug)' { (Maskiere-LeitstandGeheimnisse '{ "url": "x", "token": "geheim12345678" }') -eq '{ "url": "x", "token": "***" }' }
Pruefe 'Maskierung: Bearer …' { (Maskiere-LeitstandGeheimnisse 'Authorization: Bearer abc.def-123456') -eq 'Authorization: Bearer ***' }
Pruefe 'Maskierung: Text ohne Geheimnis bleibt unverändert' { (Maskiere-LeitstandGeheimnisse 'Leitstand: leitstand.example.at') -eq 'Leitstand: leitstand.example.at' }

Pruefe 'Rechnername: unverändert' { (Bereinige-LeitstandRechnername 'KASSA-PC') -eq 'KASSA-PC' }
Pruefe 'Rechnername: Leerzeichen, Anführungszeichen, #, $, Umlaute werden entfernt' { (Bereinige-LeitstandRechnername ' Küche "PC" #1 $x ') -eq 'KchePC1x' }
Pruefe 'Rechnername: höchstens 63 Zeichen' { (Bereinige-LeitstandRechnername ('a' * 100)).Length -eq 63 }
Pruefe 'Rechnername: leer oder nur Sonderzeichen → $null' { ($null -eq (Bereinige-LeitstandRechnername '')) -and ($null -eq (Bereinige-LeitstandRechnername '   ')) -and ($null -eq (Bereinige-LeitstandRechnername '"§%&')) }

$zl = Zerlege-LeitstandEnvText -Text "A=1`r`nB=2`nC=3"
Pruefe 'Zeilen zerlegen: jede Zeile behält ihr eigenes Ende (CRLF, LF, keins)' { $zl.Count -eq 3 -and $zl[0].Ende -eq "`r`n" -and $zl[1].Ende -eq "`n" -and $zl[2].Ende -eq '' -and $zl[2].Text -eq 'C=3' }
Pruefe 'Zeilen zerlegen: Text mit abschließendem Umbruch hat keine leere Schlusszeile' { (Zerlege-LeitstandEnvText -Text "A=1`n").Count -eq 1 }
Pruefe 'Zeilen zerlegen: leerer Text → keine Zeilen' { (Zerlege-LeitstandEnvText -Text '').Count -eq 0 }
Pruefe 'Zeilen zerlegen: Leerzeilen bleiben erhalten' { (Zerlege-LeitstandEnvText -Text "A=1`n`nB=2`n").Count -eq 3 }

# =============================================================================
Gruppe '2. Konfiguration prüfen'
# =============================================================================

$jsonOk = '{ "url": "' + $URL + '", "token": "' + $TOKEN + '" }'
$e = Lies-Konfig $jsonOk
Pruefe 'Gültige Konfiguration: keine Fehler, Url/Host/Token übernommen' { $e.Fehler.Count -eq 0 -and $e.Konfig.Url -eq $URL -and $e.Konfig.UrlHost -eq 'leitstand.example.at' -and $e.Konfig.Token -eq $TOKEN }
Pruefe 'Gültige Konfiguration: das Token steht in der Geheimnisliste' { $e.Konfig.Geheimnisse -contains $TOKEN }
Pruefe 'Gültige Konfiguration: Konfig-Verzeichnis wird mitgegeben' { $e.Konfig.Verzeichnis -eq 'C:\konfig' }

$e = Lies-Konfig '{ "token": "tok_Dummy-0123456789" }'
Pruefe 'url fehlt → Fehler (ohne Werte)' { $e.Fehler.Count -ge 1 -and (($e.Fehler -join ' ') -match "'url'") -and (($e.Fehler -join ' ') -notmatch 'Dummy') }
$e = Lies-Konfig ('{ "url": "' + $URL + '" }')
Pruefe 'token fehlt → Fehler' { $e.Fehler.Count -ge 1 -and (($e.Fehler -join ' ') -match "'token'") }
$e = Lies-Konfig '{ }'
Pruefe 'Leeres Objekt → beide Felder werden bemängelt' { $e.Fehler.Count -eq 2 }
$e = Lies-Konfig ('{ "url": "  ", "token": "' + $TOKEN + '" }')
Pruefe 'url nur Leerzeichen → wie fehlend' { (($e.Fehler -join ' ') -match "'url' fehlt") }

foreach ($falsch in @(
  @('http:// statt https://',        'http://leitstand.example.at/hb'),
  @('ftp://',                        'ftp://leitstand.example.at/hb'),
  @('ohne Schema',                   'leitstand.example.at/hb'),
  @('Leerzeichen in der Adresse',    'https://leitstand.example.at/a b'),
  @('Anführungszeichen',             'https://leitstand.example.at/a"b'),
  @('Dollarzeichen (Compose)',       'https://leitstand.example.at/a$b'),
  @('Raute (Kommentar in .env)',     'https://leitstand.example.at/a#b'),
  @('Backslash',                     'https://leitstand.example.at\hb'),
  @('Zugangsdaten in der Adresse',   'https://benutzer:geheimes-pw@leitstand.example.at/hb'),
  @('kein Host',                     'https://'),
  @('nur Pfad',                      'https:///hb'),
  @('zu lang',                       ('https://leitstand.example.at/' + ('a' * 600)))
)) {
  $json = ('{ "url": "' + $falsch[1].Replace('\', '\\').Replace('"', '\"') + '", "token": "' + $TOKEN + '" }')
  $e = Lies-Konfig $json
  Pruefe ('url ungültig (' + $falsch[0] + ') → Fehler OHNE den Wert') { $e.Fehler.Count -ge 1 -and (($e.Fehler -join ' ') -notmatch 'geheimes-pw') -and (($e.Fehler -join ' ') -notmatch 'leitstand\.example') }
}
$e = Lies-Konfig ('{ "url": "https://203.0.113.7:8443/api/v1/heartbeat?kasse=7&x=1", "token": "' + $TOKEN + '" }')
Pruefe 'url mit IP, Port, Parametern ist erlaubt; Host ohne Port' { $e.Fehler.Count -eq 0 -and $e.Konfig.UrlHost -eq '203.0.113.7' }
$e = Lies-Konfig ('{ "url": "HTTPS://Leitstand.Example.AT/hb", "token": "' + $TOKEN + '" }')
Pruefe 'Schema in Großbuchstaben: erlaubt (Uri normalisiert den Host)' { $e.Fehler.Count -eq 0 -and $e.Konfig.UrlHost -eq 'leitstand.example.at' }

foreach ($falsch in @(
  @('zu kurz', 'kurz123'),
  @('Leerzeichen', 'tok mit leerzeichen 12345'),
  @('Dollarzeichen', 'tok$Dummy12345678'),
  @('Anführungszeichen', 'tok"Dummy12345678'),
  @('Apostroph', "tok'Dummy12345678"),
  @('Raute', 'tok#Dummy12345678'),
  @('Backslash', 'tok\Dummy12345678'),
  @('Umlaut', 'tokÜDummy12345678'),
  @('Prozent', 'tok%Dummy12345678'),
  @('zu lang', ('x' * 513))
)) {
  $json = ('{ "url": "' + $URL + '", "token": "' + $falsch[1].Replace('\', '\\').Replace('"', '\"') + '" }')
  $e = Lies-Konfig $json
  Pruefe ('token ungültig (' + $falsch[0] + ') → Fehler OHNE den Wert') { $e.Fehler.Count -ge 1 -and (($e.Fehler -join ' ') -notmatch [regex]::Escape($falsch[1])) -and $e.Konfig.Token -eq $null }
}
$e = Lies-Konfig ('{ "url": "' + $URL + '", "token": "' + ('A1._~:+/=-' * 5) + '" }')
Pruefe 'token: alle erlaubten Sonderzeichen . _ ~ : + / = - sind gültig' { $e.Fehler.Count -eq 0 }
$e = Lies-Konfig ('{ "url": "' + $URL + '", "token": "kurz" }')
Pruefe 'auch ein ungültiges Token steht in der Geheimnisliste (wird nie ausgegeben)' { $e.Konfig.Geheimnisse -contains 'kurz' }

$e = Lies-Konfig ('{ "url": 42, "token": "' + $TOKEN + '" }')
Pruefe 'url kein Text → Fehler' { ($e.Fehler -join ' ') -match "'url' muss Text sein" }
$e = Lies-Konfig ('{ "url": "' + $URL + '", "token": 12345678 }')
Pruefe 'token als Zahl → Fehler (muss Text sein)' { ($e.Fehler -join ' ') -match "'token' muss Text sein" }

$e = Lies-Konfig ('{ "url": "' + $URL + '", "token": "' + $TOKEN + '", "tokenn": "x" }')
Pruefe 'Tippfehler im Feldnamen → Warnung „Unbekanntes Feld"' { $e.Fehler.Count -eq 0 -and (($e.Warnungen -join ' ') -match 'Unbekanntes Feld') }
$e = Lies-Konfig ('{ "_kommentar": "egal", "url": "' + $URL + '", "token": "' + $TOKEN + '" }')
Pruefe 'Felder mit führendem _ sind Kommentare (keine Warnung)' { $e.Warnungen.Count -eq 0 }
$e = Lies-Konfig ('{ "url": "https://ERSETZEN-DURCH-DEN-HOST/hb", "token": "' + $TOKEN + '" }')
Pruefe 'Nicht ersetzter Platzhalter in url → Fehler' { ($e.Fehler -join ' ') -match 'Platzhalter' }
$e = Lies-Konfig ('{ "url": "' + $URL + '", "token": "ERSETZEN-DURCH-DAS-TOKEN-DIESER-BOX" }')
Pruefe 'Nicht ersetzter Platzhalter im Token → Fehler' { ($e.Fehler -join ' ') -match 'Platzhalter' }
Pruefe 'JSON-Array statt Objekt → Fehler' { (Pruefe-LeitstandKonfig -Roh (@(1, 2) | ConvertTo-Json | ConvertFrom-Json)).Fehler.Count -ge 1 }
Pruefe 'kein Objekt ($null) → Fehler' { (Pruefe-LeitstandKonfig -Roh $null).Fehler.Count -eq 1 }

# Datei lesen — Fehlerfälle dürfen den Dateiinhalt nicht preisgeben
$tmp = Neues-Tempverzeichnis
$r = Lese-LeitstandKonfig -Pfad (Join-Path $tmp 'gibt-es-nicht.json')
Pruefe 'Datei fehlt → Fehlermeldung, kein Absturz' { $null -eq $r.Konfig -and $r.Fehler.Count -eq 1 -and ($r.Fehler[0] -match 'nicht gefunden') }
Schreibe-Text (Join-Path $tmp 'kaputt.json') ('{ "token": "' + $TOKEN + '" "url": "x" }')
$o = Fange-Ausgabe { Lese-LeitstandKonfig -Pfad (Join-Path $tmp 'kaputt.json') }
Pruefe 'Kaputtes JSON → Fehler, der Fehlertext enthält nichts aus der Datei' { $null -eq $o.Ergebnis.Konfig -and (($o.Ergebnis.Fehler -join ' ') -notmatch [regex]::Escape($TOKEN)) -and ($o.Text -notmatch [regex]::Escape($TOKEN)) }
Schreibe-Text (Join-Path $tmp 'leer.json') ''
Pruefe 'Leere Datei → Fehler (kein Absturz)' { (Lese-LeitstandKonfig -Pfad (Join-Path $tmp 'leer.json')).Fehler.Count -ge 1 }
Schreibe-Text (Join-Path $tmp 'ok.json') $jsonOk
$r = Lese-LeitstandKonfig -Pfad (Join-Path $tmp 'ok.json')
Pruefe 'Datei lesen: gültig; Konfig-Verzeichnis = Ordner der Datei; Token wird als Geheimnis gemerkt' { $r.Fehler.Count -eq 0 -and $r.Konfig.Verzeichnis -eq $tmp -and ($script:LdGeheimnisse -contains $TOKEN) }
Schreibe-Text (Join-Path $tmp 'bom.json') $jsonOk $true
Pruefe 'Datei mit BOM (Notepad) wird gelesen' { (Lese-LeitstandKonfig -Pfad (Join-Path $tmp 'bom.json')).Fehler.Count -eq 0 }
Schreibe-Text (Join-Path $tmp 'umlaut.json') ('{ "_kommentar": "Küche & Büro", "url": "' + $URL + '", "token": "' + $TOKEN + '" }') $false
Pruefe 'Datei mit Umlauten (UTF-8 ohne BOM) wird gelesen' { (Lese-LeitstandKonfig -Pfad (Join-Path $tmp 'umlaut.json')).Fehler.Count -eq 0 }
$script:LdGeheimnisse = @()

# Beispieldatei
$bsp = Get-Content -LiteralPath (Join-Path $here 'leitstand.example.json') -Raw -Encoding UTF8
Pruefe 'Beispieldatei: gültiges JSON' { $null -ne ($bsp | ConvertFrom-Json) }
$eb = Pruefe-LeitstandKonfig -Roh ($bsp | ConvertFrom-Json) -Verzeichnis $here
Pruefe 'Beispieldatei: unveränderte Platzhalter werden vom Installer abgelehnt (url UND token)' { ($eb.Fehler -join ' ') -match "'url'" -and ($eb.Fehler -join ' ') -match "'token'" -and ($eb.Fehler -join ' ') -match 'Platzhalter' }
$bspOk = ($bsp -replace '"https://[^"]*ERSETZEN[^"]*"', ('"' + $URL + '"')) -replace '"[^"]*ERSETZEN[^"]*"', ('"' + $TOKEN + '"')
$ebo = Pruefe-LeitstandKonfig -Roh ($bspOk | ConvertFrom-Json) -Verzeichnis $here
Pruefe 'Beispieldatei: mit ersetzten Platzhaltern vollständig gültig (auch keine Warnung wegen der _-Kommentare)' { $ebo.Fehler.Count -eq 0 -and $ebo.Warnungen.Count -eq 0 }
Pruefe 'Beispieldatei: alle bekannten Felder sind dokumentiert' {
  $fehlt = @($script:LdBekannteFelder | Where-Object { $bsp -notmatch ('"' + $_ + '"') })
  $fehlt.Count -eq 0
}
Pruefe 'Beispieldatei: enthält kein echtes Token (nur Platzhalter)' { $bsp -notmatch 'tok_' }
Pruefe '.gitignore schützt die echte Konfiguration' {
  $gi = Get-Content -LiteralPath (Join-Path $here '..\.gitignore') -Raw
  ($gi -match '(?m)^ops/leitstand\.json\s*$') -and ($gi -match '(?m)^ops/leitstand\*\.local\.json\s*$')
}

# =============================================================================
Gruppe '3. .env-Text bearbeiten (reine Funktion)'
# =============================================================================

$basis = "POSTGRES_PASSWORD=pw1`r`nMASTER_PASSPHRASE=geheim-nie-aendern`r`nJWT_SECRET=jwt`r`nFRONTEND_PORT=80`r`n"

# --- Ergänzen --------------------------------------------------------------------
$b = Baue-LeitstandEnvText -EnvText $basis -Werte (Werte)
Pruefe 'Ergänzen: Leerzeile + Kopfzeile + die vier Schlüssel am Ende, Rest unverändert' {
  $b.Text -ceq ($basis + "`r`n" + $KOPF + "`r`nLEITSTAND_URL=$URL`r`nLEITSTAND_TOKEN=$TOKEN`r`nLEITSTAND_HOSTNAME=KASSA-PC`r`nLEITSTAND_OS=windows`r`n")
}
Pruefe 'Ergänzen: alle vier als hinzugefügt gemeldet' { (@($b.Aenderungen | Where-Object { $_.Art -eq 'hinzugefuegt' })).Count -eq 4 }
$b = Baue-LeitstandEnvText -EnvText ($basis.Replace("`r`n", "`n")) -Werte (Werte)
Pruefe 'Ergänzen in LF-Datei: neue Zeilen mit LF (kein CRLF eingeschleppt)' { $b.Text -notmatch "`r" -and $b.Text.EndsWith("LEITSTAND_OS=windows`n") }
$b = Baue-LeitstandEnvText -EnvText 'A=1' -Werte (Werte @{ 'LEITSTAND_HOSTNAME' = @{ Wert = 'X'; NurWennFehlt = $true } })
Pruefe 'Ergänzen bei Datei OHNE abschließenden Umbruch: die letzte Zeile wird abgeschlossen, nichts verklebt' { $b.Text.StartsWith("A=1`n`n" + $KOPF + "`nLEITSTAND_URL=") }
$b = Baue-LeitstandEnvText -EnvText '' -Werte (Werte)
Pruefe 'Ergänzen in leerer Datei: ohne Leerzeile davor' { $b.Text.StartsWith($KOPF + "`nLEITSTAND_URL=") }
$b = Baue-LeitstandEnvText -EnvText $null -Werte (Werte)
Pruefe 'Ergänzen bei $null-Text (kein Absturz)' { $b.Text.Contains('LEITSTAND_TOKEN=' + $TOKEN) }
$b = Baue-LeitstandEnvText -EnvText ($basis + "`r`n") -Werte (Werte)
Pruefe 'Datei endet schon mit Leerzeile: keine zweite dazu' { $b.Text.Contains("FRONTEND_PORT=80`r`n`r`n" + $KOPF) -and -not $b.Text.Contains("`r`n`r`n`r`n") }

# --- Unverändert / ersetzen -------------------------------------------------------
$voll = $basis + "`r`n" + $KOPF + "`r`nLEITSTAND_URL=$URL`r`nLEITSTAND_TOKEN=$TOKEN`r`nLEITSTAND_HOSTNAME=KASSA-PC`r`nLEITSTAND_OS=windows`r`n"
$b = Baue-LeitstandEnvText -EnvText $voll -Werte (Werte)
Pruefe 'Gleiche Werte: Text bleibt BYTE-GLEICH (Idempotenz)' { $b.Text -ceq $voll -and (@($b.Aenderungen | Where-Object { $_.Art -ne 'unveraendert' -and $_.Art -ne 'behalten' })).Count -eq 0 }
$b = Baue-LeitstandEnvText -EnvText $voll -Werte (Werte @{ 'LEITSTAND_TOKEN' = @{ Wert = $TOKEN2; NurWennFehlt = $false } })
Pruefe 'Neues Token: nur diese Zeile wird ersetzt, das alte Token ist weg' {
  $b.Text -ceq $voll.Replace($TOKEN, $TOKEN2) -and $b.Text -notmatch [regex]::Escape($TOKEN + "`r") -and (@($b.Aenderungen | Where-Object { $_.Art -eq 'aktualisiert' })).Count -eq 1
}
$b = Baue-LeitstandEnvText -EnvText $voll -Werte (Werte @{ 'LEITSTAND_URL' = @{ Wert = 'https://neu.example.at/hb'; NurWennFehlt = $false } })
Pruefe 'Neue URL: nur diese Zeile wird ersetzt' { $b.Text -ceq $voll.Replace($URL, 'https://neu.example.at/hb') }
$b = Baue-LeitstandEnvText -EnvText $voll -Werte (Werte @{ 'LEITSTAND_HOSTNAME' = @{ Wert = 'ANDERER-PC'; NurWennFehlt = $true } })
Pruefe 'Hostname „nur wenn fehlt": ein vorhandener Wert bleibt (auch von Hand geändert), gemeldet als „behalten"' { $b.Text -ceq $voll -and (@($b.Aenderungen | Where-Object { $_.Schluessel -eq 'LEITSTAND_HOSTNAME' -and $_.Art -eq 'behalten' })).Count -eq 1 }
$b = Baue-LeitstandEnvText -EnvText $voll -Werte (Werte @{ 'LEITSTAND_OS' = @{ Wert = 'linux'; NurWennFehlt = $false } })
Pruefe 'Betriebssystem wird immer nachgezogen' { $b.Text -ceq $voll.Replace('LEITSTAND_OS=windows', 'LEITSTAND_OS=linux') }

# --- Besondere Schreibweisen ------------------------------------------------------
$b = Baue-LeitstandEnvText -EnvText "A=1`nLEITSTAND_URL=https://alt.example.at/hb`nB=2`nLEITSTAND_URL=https://alt2.example.at/hb`nC=3`n" -Werte ([ordered]@{ 'LEITSTAND_URL' = @{ Wert = $URL; NurWennFehlt = $false } })
Pruefe 'Doppelte Zeilen: ALLE werden ersetzt (bei Compose gewinnt die letzte), Reihenfolge und Rest bleiben' { $b.Text -ceq "A=1`nLEITSTAND_URL=$URL`nB=2`nLEITSTAND_URL=$URL`nC=3`n" }
$b = Baue-LeitstandEnvText -EnvText "export LEITSTAND_URL=https://alt.example.at/hb`n" -Werte ([ordered]@{ 'LEITSTAND_URL' = @{ Wert = $URL; NurWennFehlt = $false } })
Pruefe '„export LEITSTAND_URL=…" wird erkannt und ersetzt' { $b.Text -ceq "LEITSTAND_URL=$URL`n" }
$b = Baue-LeitstandEnvText -EnvText "  LEITSTAND_URL  =  https://alt.example.at/hb  `n" -Werte ([ordered]@{ 'LEITSTAND_URL' = @{ Wert = $URL; NurWennFehlt = $false } })
Pruefe 'Einrückung und Leerzeichen um das = werden erkannt' { $b.Text -ceq "LEITSTAND_URL=$URL`n" }
$b = Baue-LeitstandEnvText -EnvText "LEITSTAND_URL=`"$URL`"`n" -Werte ([ordered]@{ 'LEITSTAND_URL' = @{ Wert = $URL; NurWennFehlt = $false } })
Pruefe 'Gleicher Wert in Anführungszeichen: Zeile bleibt wie sie ist' { $b.Text -ceq "LEITSTAND_URL=`"$URL`"`n" }
$b = Baue-LeitstandEnvText -EnvText "LEITSTAND_URL=`n" -Werte ([ordered]@{ 'LEITSTAND_URL' = @{ Wert = $URL; NurWennFehlt = $false } })
Pruefe 'Leerer vorhandener Wert (LEITSTAND_URL=) wird gefüllt' { $b.Text -ceq "LEITSTAND_URL=$URL`n" }
$b = Baue-LeitstandEnvText -EnvText "# LEITSTAND_URL=https://beispiel`n# LEITSTAND_TOKEN=\n" -Werte ([ordered]@{ 'LEITSTAND_URL' = @{ Wert = $URL; NurWennFehlt = $false } })
Pruefe 'Ausgekommentierte Zeilen zählen nicht als vorhanden (bleiben stehen, der Schlüssel wird ergänzt)' { $b.Text.StartsWith("# LEITSTAND_URL=https://beispiel`n# LEITSTAND_TOKEN=\n") -and $b.Text.EndsWith("LEITSTAND_URL=$URL`n") }
$b = Baue-LeitstandEnvText -EnvText "MY_LEITSTAND_URL=x`nLEITSTAND_URL_ALT=y`n" -Werte ([ordered]@{ 'LEITSTAND_URL' = @{ Wert = $URL; NurWennFehlt = $false } })
Pruefe 'Ähnliche Schlüssel (MY_LEITSTAND_URL, LEITSTAND_URL_ALT) werden nicht angefasst' { $b.Text.StartsWith("MY_LEITSTAND_URL=x`nLEITSTAND_URL_ALT=y`n") -and $b.Text.EndsWith("LEITSTAND_URL=$URL`n") }
$b = Baue-LeitstandEnvText -EnvText "A=1`r`nB=2`nC=3`r`n" -Werte ([ordered]@{ 'LEITSTAND_URL' = @{ Wert = $URL; NurWennFehlt = $false } })
Pruefe 'Gemischte Zeilenenden: vorhandene Zeilen behalten ihr eigenes Ende' { $b.Text.StartsWith("A=1`r`nB=2`nC=3`r`n") }
$b = Baue-LeitstandEnvText -EnvText "NAME=Küche & Büro ✓`n" -Werte (Werte)
Pruefe 'Umlaute und Sonderzeichen anderer Zeilen bleiben erhalten' { $b.Text.StartsWith("NAME=Küche & Büro ✓`n") }
$tokenMitDollar = 'tok$ABC'
$b = Baue-LeitstandEnvText -EnvText "A=1`n" -Werte ([ordered]@{ 'LEITSTAND_TOKEN' = @{ Wert = $tokenMitDollar; NurWennFehlt = $false } })
Pruefe 'Werte mit $ werden wörtlich geschrieben (kein Regex-/Platzhalter-Effekt in der Ersetzung)' { $b.Text.Contains("LEITSTAND_TOKEN=tok`$ABC`n") }
$bAlt = Baue-LeitstandEnvText -EnvText "LEITSTAND_TOKEN=alt`n" -Werte ([ordered]@{ 'LEITSTAND_TOKEN' = @{ Wert = 'tok$1&x\0'; NurWennFehlt = $false } })
Pruefe 'Beim Ersetzen: $1, &, \0 im neuen Wert bleiben wörtlich' { $bAlt.Text -ceq "LEITSTAND_TOKEN=tok`$1&x\0`n" }

# --- Sicherheitsnetz --------------------------------------------------------------
Pruefe 'Sicherheitsnetz: nur Leitstand-Zeilen geändert → in Ordnung' { Pruefe-LeitstandEnvUnveraendert -Vorher $basis -Nachher (Baue-LeitstandEnvText -EnvText $basis -Werte (Werte)).Text }
Pruefe 'Sicherheitsnetz: eine andere Zeile geändert → Alarm' { -not (Pruefe-LeitstandEnvUnveraendert -Vorher $basis -Nachher $basis.Replace('geheim-nie-aendern', 'anders')) }
Pruefe 'Sicherheitsnetz: eine Zeile fehlt → Alarm' { -not (Pruefe-LeitstandEnvUnveraendert -Vorher $basis -Nachher $basis.Replace("JWT_SECRET=jwt`r`n", '')) }
Pruefe 'Sicherheitsnetz: Reihenfolge vertauscht → Alarm' { -not (Pruefe-LeitstandEnvUnveraendert -Vorher "A=1`nB=2`n" -Nachher "B=2`nA=1`n") }
Pruefe 'Sicherheitsnetz: eine Zeile dazugekommen → Alarm' { -not (Pruefe-LeitstandEnvUnveraendert -Vorher "A=1`n" -Nachher "A=1`nZ=9`n") }
Pruefe 'Sicherheitsnetz: Zeilenenden (CRLF ↔ LF) und Leerzeilen am Ende sind kein Unterschied' { Pruefe-LeitstandEnvUnveraendert -Vorher "A=1`r`nB=2`r`n" -Nachher "A=1`nB=2`n`n`n" }

# =============================================================================
Gruppe '4. .env schreiben (Datei: atomar, geprüft, nur wenn nötig)'
# =============================================================================

$ordner = Neues-Tempverzeichnis
$envDatei = Join-Path $ordner '.env'
Schreibe-Text $envDatei $basis $true      # wie vom Installer erzeugt: UTF-8 mit BOM
$s = Schreibe-LeitstandEnv -EnvDatei $envDatei -Werte (Werte)
Pruefe 'Schreiben: Erfolg, geändert, vier Schlüssel ergänzt' { $s.Erfolg -and $s.Geaendert -and (@($s.Aenderungen | Where-Object { $_.Art -eq 'hinzugefuegt' })).Count -eq 4 }
$nachher = Lies-Text $envDatei
Pruefe 'Schreiben: Inhalt = alter Inhalt + Leitstand-Block (MASTER_PASSPHRASE & Co. unverändert)' {
  $nachher -ceq ($basis + "`r`n" + $KOPF + "`r`nLEITSTAND_URL=$URL`r`nLEITSTAND_TOKEN=$TOKEN`r`nLEITSTAND_HOSTNAME=KASSA-PC`r`nLEITSTAND_OS=windows`r`n")
}
Pruefe 'Schreiben: keine temporäre Datei bleibt liegen' { @(Get-ChildItem -LiteralPath $ordner -Force | Where-Object { $_.Name -ne '.env' }).Count -eq 0 }
$bytes1 = Lies-Bytes $envDatei
$zeit1  = (Get-Item -LiteralPath $envDatei).LastWriteTimeUtc
Start-Sleep -Milliseconds 1100
$s = Schreibe-LeitstandEnv -EnvDatei $envDatei -Werte (Werte)
Pruefe 'Zweiter Lauf: Erfolg, NICHT geändert — Bytes und Änderungszeit der Datei bleiben' {
  $s.Erfolg -and -not $s.Geaendert -and (Gleiche-Bytes $bytes1 (Lies-Bytes $envDatei)) -and ((Get-Item -LiteralPath $envDatei).LastWriteTimeUtc -eq $zeit1)
}
$s = Schreibe-LeitstandEnv -EnvDatei $envDatei -Werte (Werte @{ 'LEITSTAND_TOKEN' = @{ Wert = $TOKEN2; NurWennFehlt = $false } })
$nach2 = Lies-Text $envDatei
Pruefe 'Token-Wechsel: nur die Tokenzeile ändert sich' { $s.Erfolg -and $s.Geaendert -and $nach2 -ceq $nachher.Replace($TOKEN, $TOKEN2) -and $nach2 -notmatch [regex]::Escape($TOKEN + "`r") }

$s = Schreibe-LeitstandEnv -EnvDatei (Join-Path $ordner 'gibt-es-nicht.env') -Werte (Werte)
Pruefe 'Keine .env: Fehler mit klarem Text (es wird keine angelegt)' { -not $s.Erfolg -and $s.Fehler -match 'nicht gefunden' -and -not (Test-Path (Join-Path $ordner 'gibt-es-nicht.env')) }

# Gesperrte Datei: die .env bleibt heil, die temporäre Datei verschwindet
$gesperrt = Join-Path $ordner 'gesperrt.env'
Schreibe-Text $gesperrt $basis
$sperre = [System.IO.File]::Open($gesperrt, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)
try {
  $s = Schreibe-LeitstandEnv -EnvDatei $gesperrt -Werte (Werte)
} finally { $sperre.Dispose() }
Pruefe 'Gesperrte .env: Fehler gemeldet, kein Absturz, Datei unverändert, keine temporäre Datei' {
  -not $s.Erfolg -and $s.Fehler -ne '' -and ((Lies-Text $gesperrt) -ceq $basis) -and -not (Test-Path ($gesperrt + '.leitstand.tmp'))
}

# =============================================================================
Gruppe '5. Invoke-Leitstand (voller Ablauf in einem temporären Ziel)'
# =============================================================================

function Neues-Ziel($EnvInhalt = $basis, $Konfig = $jsonOk) {   # (ohne [string]: $null bleibt $null und heißt „gar nicht anlegen")
  $z = Neues-Tempverzeichnis
  if ($null -ne $EnvInhalt) { Schreibe-Text (Join-Path $z '.env') $EnvInhalt $true }
  if ($null -ne $Konfig) { Schreibe-Text (Join-Path $z 'leitstand.json') $Konfig }
  return $z
}

# --- Voller Lauf ------------------------------------------------------------------
$z = Neues-Ziel
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'Kassa PC 1' }
$erg = $o.Ergebnis
Pruefe 'Voller Lauf: Erfolg, geändert, Meldung „eingetragen"' { $erg.Ausgefuehrt -and $erg.Erfolg -and $erg.Geaendert -and $erg.Meldung -eq 'eingetragen' }
Pruefe 'Voller Lauf: .env hat URL, Token, Rechnername (bereinigt) und Betriebssystem' {
  $t = Lies-Text (Join-Path $z '.env')
  $t.Contains("LEITSTAND_URL=$URL`r`n") -and $t.Contains("LEITSTAND_TOKEN=$TOKEN`r`n") -and $t.Contains("LEITSTAND_HOSTNAME=KassaPC1`r`n") -and $t.Contains("LEITSTAND_OS=windows`r`n")
}
Pruefe 'Voller Lauf: das Token steht in KEINER Ausgabe' { $o.Text -notmatch [regex]::Escape($TOKEN) }
Pruefe 'Voller Lauf: nennt den Leitstand-Host und den Kontrollweg, nicht die ganze Adresse' { ($o.Text -match 'leitstand\.example\.at') -and ($o.Text -match 'Testmeldung senden') -and ($o.Text -notmatch 'api/v1') }
Pruefe 'Voller Lauf: alle übrigen Zeilen der .env sind unverändert' { Pruefe-LeitstandEnvUnveraendert -Vorher $basis -Nachher (Lies-Text (Join-Path $z '.env')) }

$o2 = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'Kassa PC 1' }
Pruefe 'Zweiter Lauf: Erfolg, „unverändert", die .env wird nicht angefasst' { $o2.Ergebnis.Erfolg -and -not $o2.Ergebnis.Geaendert -and $o2.Ergebnis.Meldung -eq 'unverändert' -and ($o2.Text -match 'schon so eingetragen') }
Pruefe 'Zweiter Lauf: Token wieder in keiner Ausgabe' { $o2.Text -notmatch [regex]::Escape($TOKEN) }

Schreibe-Text (Join-Path $z 'leitstand.json') ('{ "url": "' + $URL + '", "token": "' + $TOKEN2 + '" }')
$o3 = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'ANDERER-NAME' }
$t3 = Lies-Text (Join-Path $z '.env')
Pruefe 'Neues Token: ersetzt das alte (gemeldet als aktualisiert); alter Rechnername bleibt, alte/neue Tokens nie in der Ausgabe' {
  $o3.Ergebnis.Geaendert -and $t3.Contains("LEITSTAND_TOKEN=$TOKEN2") -and $t3 -notmatch [regex]::Escape($TOKEN + "`r") -and $t3.Contains('LEITSTAND_HOSTNAME=KassaPC1') -and
  ($o3.Text -match 'aktualisiert') -and ($o3.Text -notmatch [regex]::Escape($TOKEN)) -and ($o3.Text -notmatch [regex]::Escape($TOKEN2))
}

$z = Neues-Ziel
Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'PC' -Os 'Windows' } | Out-Null
Pruefe 'Betriebssystem wird kleingeschrieben übernommen' { (Lies-Text (Join-Path $z '.env')).Contains('LEITSTAND_OS=windows') }
$z = Neues-Ziel
Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'PC' -Os 'amiga' } | Out-Null
Pruefe 'Unbekanntes Betriebssystem → „andere"' { (Lies-Text (Join-Path $z '.env')).Contains('LEITSTAND_OS=andere') }
$z = Neues-Ziel
Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername '"§%' } | Out-Null
Pruefe 'Rechnername ohne verwertbare Zeichen: LEITSTAND_HOSTNAME wird weggelassen (nichts Erfundenes)' { -not (Lies-Text (Join-Path $z '.env')).Contains('LEITSTAND_HOSTNAME') }
$z = Neues-Ziel
Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z } | Out-Null
Pruefe 'Ohne -Rechnername: der Computername des PCs' { (Lies-Text (Join-Path $z '.env')).Contains('LEITSTAND_HOSTNAME=' + (Bereinige-LeitstandRechnername $env:COMPUTERNAME)) }

# --- Trockenlauf ------------------------------------------------------------------
$z = Neues-Ziel
$vorherBytes = Lies-Bytes (Join-Path $z '.env')
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'KASSA-PC' -Trockenlauf }
Pruefe 'Trockenlauf: Erfolg, Plan sichtbar (ergänzen URL, Token maskiert), .env BYTE-GLEICH' {
  $o.Ergebnis.Erfolg -and ($o.Text -match 'LEITSTAND_URL=' + [regex]::Escape($URL)) -and ($o.Text -match 'LEITSTAND_TOKEN=\*\*\*') -and (Gleiche-Bytes $vorherBytes (Lies-Bytes (Join-Path $z '.env')))
}
Pruefe 'Trockenlauf: das Token steht in KEINER Ausgabe' { $o.Text -notmatch [regex]::Escape($TOKEN) }
$z = Neues-Ziel $null
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'KASSA-PC' -Trockenlauf }
Pruefe 'Trockenlauf ohne vorhandene .env (Code noch nicht installiert): Plan trotzdem, legt nichts an' { $o.Ergebnis.Erfolg -and ($o.Text -match 'entsteht erst bei der Installation') -and -not (Test-Path (Join-Path $z '.env')) }
$z = Neues-Ziel ($voll)
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'KASSA-PC' -Trockenlauf }
Pruefe 'Trockenlauf bei schon eingetragener .env: „unverändert lassen" / „behalten"' { ($o.Text -match 'unverändert lassen') -and ($o.Text -match 'behalten') }

# --- Fehlerfälle: nie werfen, nie das Token ausgeben ------------------------------
$z = Neues-Ziel $basis ('{ "url": "' + $URL + '", "token": "kurz" }')
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z }
Pruefe 'Ungültiges Token: Fehler + Hinweis „Kassa wird trotzdem installiert", .env unberührt' { -not $o.Ergebnis.Erfolg -and $o.Ergebnis.Meldung -eq 'Konfiguration fehlerhaft' -and ($o.Text -match 'trotzdem installiert') -and ((Lies-Text (Join-Path $z '.env')) -ceq $basis) }
$z = Neues-Ziel $basis ('{ "url": "' + $URL + '", "token": "ERSETZEN-DURCH-DAS-TOKEN-DIESER-BOX" }')
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z }
Pruefe 'Platzhalter nicht ersetzt: Fehler, .env unberührt' { -not $o.Ergebnis.Erfolg -and ($o.Text -match 'Platzhalter') -and ((Lies-Text (Join-Path $z '.env')) -ceq $basis) }
$z = Neues-Ziel $basis ('{ "token": "' + $TOKEN + '" "url": "x" }')
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z }
Pruefe 'Kaputtes JSON: Fehler ohne Dateiinhalt, Token nirgends' { -not $o.Ergebnis.Erfolg -and ($o.Text -notmatch [regex]::Escape($TOKEN)) -and ($o.Text -match 'kein gültiges JSON') }
$z = Neues-Ziel
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'gibt-es-nicht.json') -Ziel $z }
Pruefe 'Konfiguration fehlt: Fehler + Hinweis, kein Absturz' { -not $o.Ergebnis.Erfolg -and ($o.Text -match 'nicht gefunden') }
$z = Neues-Ziel $null
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z }
Pruefe 'Keine .env im Ziel: Fehler + Hinweis, kein Absturz, Token nirgends' { -not $o.Ergebnis.Erfolg -and $o.Ergebnis.Meldung -eq 'Schreiben fehlgeschlagen' -and ($o.Text -match 'trotzdem installiert') -and ($o.Text -notmatch [regex]::Escape($TOKEN)) }
$z = Neues-Ziel
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel ('Z:\gibt\es\nicht\' + [char]0 + 'x') }
Pruefe 'Unsinniges Ziel: wirft nicht' { -not $o.Ergebnis.Erfolg }
$z = Neues-Ziel $basis ('{ "url": "https://203.0.113.9/hb", "token": "' + $TOKEN + '", "extra": "x" }')
$o = Fange-Ausgabe { Invoke-Leitstand -KonfigPfad (Join-Path $z 'leitstand.json') -Ziel $z -Rechnername 'PC' }
Pruefe 'Warnung bei unbekanntem Feld, Schritt läuft trotzdem' { $o.Ergebnis.Erfolg -and ($o.Text -match 'Unbekanntes Feld') }

# --- Finde-LeitstandKonfig --------------------------------------------------------
$ordA = Neues-Tempverzeichnis; $ordB = Neues-Tempverzeichnis; $ordC = Neues-Tempverzeichnis
Schreibe-Text (Join-Path $ordA 'leitstand.json') '{}'
Schreibe-Text (Join-Path $ordB 'leitstand.json') '{}'
$vorherOrt = (Get-Location).Path
Set-Location $ordB
Pruefe 'Konfig-Suche: ausdrücklicher Pfad hat Vorrang' { (Finde-LeitstandKonfig -Pfad 'X:\egal.json' -InstallerOrdner $ordA) -eq 'X:\egal.json' }
Pruefe 'Konfig-Suche: sonst neben dem Installer' { (Finde-LeitstandKonfig -InstallerOrdner $ordA) -eq (Join-Path $ordA 'leitstand.json') }
Pruefe 'Konfig-Suche: sonst im aktuellen Ordner' { (Finde-LeitstandKonfig -InstallerOrdner $ordC) -eq (Join-Path $ordB 'leitstand.json') }
Set-Location $ordC
Pruefe 'Konfig-Suche: nirgends → $null' { $null -eq (Finde-LeitstandKonfig -InstallerOrdner $ordC) }
Set-Location $vorherOrt

# =============================================================================
Gruppe '6. Schalter-Logik in install.ps1 / install-offline.ps1 (Block aus dem echten Skript)'
# =============================================================================

# Der Leitstand-Block wird aus dem echten Skript herausgeschnitten und mit Attrappen ausgeführt —
# so ist die Verzweigung (Konfig vorhanden? -OhneDocker? -Leitstand? Bibliothek da? …) wirklich geprüft.
$stubBibliothek = Join-Path (Neues-Tempverzeichnis) 'stub-leitstand.ps1'
Schreibe-Text $stubBibliothek @'
function Invoke-Leitstand {
  param([string]$KonfigPfad, [string]$Ziel, [string]$Os = 'windows', [string]$Rechnername = '', [switch]$Trockenlauf)
  $global:LdBlockAufruf = [pscustomobject]@{ Konfig = $KonfigPfad; Ziel = $Ziel; Os = $Os }
}
'@

function Lass-Block-Laufen {
  param([string]$Skript, [string]$StartMarke, [string]$EndMarke, [hashtable]$P, [string]$SkriptOrdner, [string]$Arbeitsordner, [bool]$BibliothekDa = $true)
  $text = [System.IO.File]::ReadAllText((Join-Path $here $Skript), [System.Text.Encoding]::UTF8)
  $von = $text.IndexOf($StartMarke); if ($von -lt 0) { throw "Marke nicht gefunden: $StartMarke" }
  $bis = $text.IndexOf($EndMarke, $von); if ($bis -lt 0) { throw 'Ende nicht gefunden' }
  # Skript-Variablen des Installers durch Testwerte ersetzen
  $block = $text.Substring($von, $bis - $von).Replace('$PSScriptRoot', '$LdTestOrdner').Replace('$paket', '$LdTestOrdner')
  $LdTestOrdner = $SkriptOrdner
  $LeitstandKonfig = [string]$P.Konfig
  $Leitstand = [bool]$P.Leitstand; $OhneLeitstand = [bool]$P.OhneLeitstand; $OhneDocker = [bool]$P.OhneDocker
  $Ziel = 'C:\kassa-pos-test'
  $global:LdBlockAufruf = $null
  $global:LdBlockHinweise = New-Object System.Collections.Generic.List[string]
  function Finde-LeitstandBibliothek { if ($BibliothekDa) { return $stubBibliothek } return $null }
  function Hinweis([string]$t) { $global:LdBlockHinweise.Add($t) }
  $vorher = (Get-Location).Path
  Set-Location $Arbeitsordner
  try { $konsole = (Invoke-Expression $block *>&1 | Out-String) } finally { Set-Location $vorher }
  return [pscustomobject]@{ Aufruf = $global:LdBlockAufruf; Hinweise = ($global:LdBlockHinweise -join ' | '); Konsole = $konsole }
}

foreach ($variante in @(
  @{ Skript = 'install.ps1';         Start = '# ── 4a. Leitstand'; Ende = '# ── 4b. Fernwartung' },
  @{ Skript = 'install-offline.ps1'; Start = '# ── 3a. Leitstand'; Ende = '# ── 3b. Fernwartung' }
)) {
  $n = $variante.Skript
  $leer = Neues-Tempverzeichnis                    # Skript-/Arbeitsordner OHNE leitstand.json
  $mitLd = Neues-Tempverzeichnis                   # Ordner MIT leitstand.json
  Schreibe-Text (Join-Path $mitLd 'leitstand.json') '{}'
  $basisP = @{ Konfig = ''; Leitstand = $false; OhneLeitstand = $false; OhneDocker = $false }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende $basisP $leer $leer
  Pruefe "$n`: ohne Konfiguration und ohne -Leitstand: übersprungen, mit Hinweiszeile" { $null -eq $r.Aufruf -and ($r.Konsole -match 'keine leitstand\.json') }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende (Umg $basisP @{ Konfig = 'C:\x\leitstand.json' }) $leer $leer
  Pruefe "$n`: -LeitstandKonfig → Schritt läuft mit diesem Pfad, dem Zielordner und Os windows" { $r.Aufruf.Konfig -eq 'C:\x\leitstand.json' -and $r.Aufruf.Ziel -eq 'C:\kassa-pos-test' -and $r.Aufruf.Os -eq 'windows' }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende $basisP $mitLd $leer
  Pruefe "$n`: leitstand.json neben dem Installer wird gefunden" { $r.Aufruf.Konfig -eq (Join-Path $mitLd 'leitstand.json') }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende $basisP $leer $mitLd
  Pruefe "$n`: leitstand.json im aktuellen Ordner wird gefunden" { $r.Aufruf.Konfig -eq (Join-Path $mitLd 'leitstand.json') }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende (Umg $basisP @{ OhneLeitstand = $true }) $mitLd $mitLd
  Pruefe "$n`: -OhneLeitstand überspringt trotz Konfiguration (ohne Hinweiszeile)" { $null -eq $r.Aufruf -and ($r.Konsole -notmatch 'keine leitstand') }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende (Umg $basisP @{ OhneDocker = $true }) $mitLd $mitLd
  Pruefe "$n`: -OhneDocker (Testlauf) trägt die .env trotzdem ein (dort entsteht ohnehin nur die .env)" { $null -ne $r.Aufruf }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende (Umg $basisP @{ OhneDocker = $true }) $leer $leer
  Pruefe "$n`: -OhneDocker ohne Konfiguration: übersprungen, still (keine Hinweiszeile im Testlauf)" { $null -eq $r.Aufruf -and ($r.Konsole -notmatch 'keine leitstand') }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende (Umg $basisP @{ Leitstand = $true }) $leer $leer
  Pruefe "$n`: -Leitstand ohne Datei läuft mit dem Standardpfad (meldet dann: nicht gefunden)" { $r.Aufruf.Konfig -eq (Join-Path $leer 'leitstand.json') }

  $r = Lass-Block-Laufen $n $variante.Start $variante.Ende $basisP $mitLd $mitLd -BibliothekDa $false
  Pruefe "$n`: Bibliothek nicht ladbar → übersprungen mit Hinweis, Installer läuft weiter" { $null -eq $r.Aufruf -and ($r.Hinweise -match 'trotzdem installiert') }
}

# --- Offline-Paket: die Bibliothek und die Vorlage kommen ins Paket, die Konfiguration NIE ---
$paketSkript = [System.IO.File]::ReadAllText((Join-Path $here 'erstelle-offline-paket.ps1'), [System.Text.Encoding]::UTF8)
Pruefe 'Offline-Paket: leitstand.ps1 und leitstand.example.json werden ins Paket kopiert' { $paketSkript -match "'leitstand\.ps1'" -and $paketSkript -match "'leitstand\.example\.json'" }
Pruefe 'Offline-Paket: die leitstand.json (mit Token) wird nirgends kopiert' { $paketSkript -notmatch "'leitstand\.json'" -and $paketSkript -notmatch 'Copy-Item[^\r\n]*leitstand\.json' }

# --- Kassa-Setup.cmd: gibt fernwartung.json UND leitstand.json neben der Datei an den Installer weiter ---
$cmd = [System.IO.File]::ReadAllText((Join-Path $here 'Kassa-Setup.cmd'))
Pruefe 'Kassa-Setup.cmd: reicht leitstand.json neben der Datei an den Installer weiter' { $cmd -match '-LeitstandKonfig "%~dp0leitstand\.json"' -and $cmd -match 'if exist "%~dp0leitstand\.json"' }
Pruefe 'Kassa-Setup.cmd: durchgehend CRLF' { ($cmd -split "`n" | Where-Object { $_ -ne '' -and -not $_.EndsWith("`r") }).Count -eq 0 }
# Die Verzweigung wirklich ausführen: der Block aus der .cmd, mit „echo" statt powershell, in einem Ordner mit/ohne die beiden Dateien
$zeilenCmd = $cmd -split "`r`n"
$cvon = [array]::IndexOf($zeilenCmd, ($zeilenCmd | Where-Object { $_ -like 'rem -- 3. Installer ausfuehren --' } | Select-Object -First 1))
$cbis = [array]::IndexOf($zeilenCmd, ':installer_fertig')
Pruefe 'Kassa-Setup.cmd: Block für den Verzweigungstest gefunden' { $cvon -ge 0 -and $cbis -gt $cvon }
if ($cvon -ge 0 -and $cbis -gt $cvon) {
  $blockCmd = ($zeilenCmd[$cvon..$cbis] -join "`r`n").Replace('powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\kassa-install.ps1"', 'echo AUFRUF:')
  $faelle = @(
    @{ Name = 'weder noch';          Fw = $false; Ld = $false; Erwartet = 'AUFRUF: ' },
    @{ Name = 'nur fernwartung.json'; Fw = $true;  Ld = $false; Erwartet = 'AUFRUF: -FernwartungKonfig "{0}fernwartung.json"' },
    @{ Name = 'nur leitstand.json';   Fw = $false; Ld = $true;  Erwartet = 'AUFRUF: -LeitstandKonfig "{0}leitstand.json"' },
    @{ Name = 'beide';               Fw = $true;  Ld = $true;  Erwartet = 'AUFRUF: -FernwartungKonfig "{0}fernwartung.json" -LeitstandKonfig "{0}leitstand.json"' }
  )
  foreach ($f in $faelle) {
    $cmdOrdner = Neues-Tempverzeichnis
    if ($f.Fw) { Schreibe-Text (Join-Path $cmdOrdner 'fernwartung.json') '{}' }
    if ($f.Ld) { Schreibe-Text (Join-Path $cmdOrdner 'leitstand.json') '{}' }
    $cmdDatei = Join-Path $cmdOrdner 'probe.cmd'
    [System.IO.File]::WriteAllText($cmdDatei, "@echo off`r`n" + $blockCmd + "`r`n", [System.Text.Encoding]::ASCII)
    $ausgabeCmd = (& "$env:SystemRoot\System32\cmd.exe" /c ('"' + $cmdDatei + '"') 2>&1 | Out-String).Trim()
    $erwartet = ($f.Erwartet -f ($cmdOrdner + '\')).Trim()
    Pruefe ('Kassa-Setup.cmd (' + $f.Name + '): richtige Parameter an den Installer') { $ausgabeCmd -eq $erwartet }
  }
}

# =============================================================================
Gruppe '7. install.ps1 / install-offline.ps1 -Trockenlauf als eigener Prozess (tut nichts, Token nie sichtbar)'
# =============================================================================

$motoren = New-Object System.Collections.Generic.List[object]
$ps51 = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (Test-Path $ps51) { $motoren.Add(@('Windows PowerShell 5.1', $ps51)) }
$pw = Get-Command pwsh -ErrorAction SilentlyContinue
if ($pw) { $motoren.Add(@('PowerShell 7 (pwsh)', $pw.Source)) }
$skripte = @(@('install.ps1', 'install.ps1'), @('install-offline.ps1', 'install-offline.ps1'))

$proz = Neues-Tempverzeichnis
Schreibe-Text (Join-Path $proz 'leitstand.json') $jsonOk
$procFw = Neues-Tempverzeichnis
Schreibe-Text (Join-Path $procFw 'fernwartung.json') ('{ "msiPfad": "a.msi", "apiToken": "1234567-DUMMYTOKENabcdefghijkl", "aliasVorlage": "{Name}" }')
New-Item -ItemType File -Path (Join-Path $procFw 'a.msi') -Force | Out-Null

foreach ($m in $motoren) {
 foreach ($s in $skripte) {
  $exe = $m[1]
  $skriptPfad = Join-Path $here $s[1]
  $name = $m[0] + ' / ' + $s[0]

  $ausgabe = & $exe -NoProfile -ExecutionPolicy Bypass -File $skriptPfad -Trockenlauf -LeitstandKonfig (Join-Path $proz 'leitstand.json') -Ziel (Join-Path $proz 'ziel') 2>&1 | Out-String
  $code = $LASTEXITCODE
  Pruefe ($name + ' -Trockenlauf -LeitstandKonfig: Exit-Code 0') { $code -eq 0 }
  Pruefe ($name + ': Plan wird angezeigt (Host, URL-Zeile, Token maskiert, Betriebssystem)') {
    ($ausgabe -match 'leitstand\.example\.at') -and ($ausgabe -match 'LEITSTAND_URL=') -and ($ausgabe -match 'LEITSTAND_TOKEN=\*\*\*') -and ($ausgabe -match 'LEITSTAND_OS=windows')
  }
  Pruefe ($name + ': das Token steht in KEINER Ausgabe') { $ausgabe -notmatch [regex]::Escape($TOKEN) }
  Pruefe ($name + ': tut nichts (keine Docker-/Installationsschritte, keine Fernwartung, keine .env angelegt)') {
    ($ausgabe -notmatch 'Prüfe Docker') -and ($ausgabe -notmatch 'Lade Kassa-Code') -and ($ausgabe -notmatch 'Installiere Code') -and ($ausgabe -notmatch 'TeamViewer') -and -not (Test-Path (Join-Path $proz 'ziel'))
  }

  # beide Konfigurationen: beide Pläne
  $ausgabe = & $exe -NoProfile -ExecutionPolicy Bypass -File $skriptPfad -Trockenlauf -LeitstandKonfig (Join-Path $proz 'leitstand.json') -FernwartungKonfig (Join-Path $procFw 'fernwartung.json') -FernwartungName 'Testkasse' -Ziel (Join-Path $proz 'ziel') 2>&1 | Out-String
  $code = $LASTEXITCODE
  Pruefe ($name + ' -Trockenlauf mit beiden Konfigurationen: Exit-Code 0, beide Pläne sichtbar') {
    $code -eq 0 -and ($ausgabe -match 'Testkasse') -and ($ausgabe -match 'assign --api-token \*\*\*') -and ($ausgabe -match 'LEITSTAND_TOKEN=\*\*\*')
  }
  Pruefe ($name + ': mit beiden Konfigurationen steht keines der Geheimnisse in der Ausgabe') { ($ausgabe -notmatch [regex]::Escape($TOKEN)) -and ($ausgabe -notmatch '1234567-DUMMYTOKEN') }

  # nur Fernwartung wie bisher
  $ausgabe = & $exe -NoProfile -ExecutionPolicy Bypass -File $skriptPfad -Trockenlauf -FernwartungKonfig (Join-Path $procFw 'fernwartung.json') -FernwartungName 'Testkasse' 2>&1 | Out-String
  $code = $LASTEXITCODE
  Pruefe ($name + ' -Trockenlauf nur mit fernwartung.json: wie bisher (Exit 0, kein Leitstand-Plan)') { $code -eq 0 -and ($ausgabe -match 'Testkasse') -and ($ausgabe -notmatch 'LEITSTAND_') }

  # fehlerhafte Konfiguration
  $schlecht = Neues-Tempverzeichnis
  Schreibe-Text (Join-Path $schlecht 'leitstand.json') ('{ "url": "http://leitstand.example.at/hb", "token": "' + $TOKEN + '" }')
  $ausgabe = & $exe -NoProfile -ExecutionPolicy Bypass -File $skriptPfad -Trockenlauf -LeitstandKonfig (Join-Path $schlecht 'leitstand.json') 2>&1 | Out-String
  $code = $LASTEXITCODE
  Pruefe ($name + ' -Trockenlauf mit fehlerhafter Konfiguration (http://): Exit-Code 1, Fehler, Token nirgends') { $code -eq 1 -and ($ausgabe -match 'https://') -and ($ausgabe -notmatch [regex]::Escape($TOKEN)) }

  # fehlende Datei
  $ausgabe = & $exe -NoProfile -ExecutionPolicy Bypass -File $skriptPfad -Trockenlauf -LeitstandKonfig (Join-Path $schlecht 'gibt-es-nicht.json') 2>&1 | Out-String
  $code = $LASTEXITCODE
  Pruefe ($name + ' -Trockenlauf mit fehlender Konfigurationsdatei: Exit-Code 1 und klare Meldung') { $code -eq 1 -and ($ausgabe -match 'nicht gefunden') }

  # gar keine Konfiguration (Skript in einen leeren Ordner kopiert, damit keine echte ops\*.json gefunden wird)
  $leerOrd = Neues-Tempverzeichnis
  Copy-Item -LiteralPath $skriptPfad -Destination (Join-Path $leerOrd $s[1])
  $vorherOrt = (Get-Location).Path
  Set-Location $leerOrd
  try { $ausgabe = & $exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $leerOrd $s[1]) -Trockenlauf 2>&1 | Out-String; $code = $LASTEXITCODE } finally { Set-Location $vorherOrt }
  Pruefe ($name + ' -Trockenlauf ohne jede Konfiguration: Exit-Code 1, nennt beide Dateien') { $code -eq 1 -and ($ausgabe -match 'fernwartung\.json') -and ($ausgabe -match 'leitstand\.json') }
 }
}
if ($motoren.Count -eq 0) { Pruefe 'PowerShell-Engine für den Prozess-Test vorhanden' { $false } }

# ---- Aufräumen + Ergebnis -----------------------------------------------------
foreach ($d in $aufraeumen) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue }

Write-Host ''
if ($script:Fehlschlaege.Count -eq 0) {
  Write-Host ("ALLE " + $script:Anzahl + " TESTS BESTANDEN (PowerShell " + $PSVersionTable.PSVersion + ")") -ForegroundColor Green
  exit 0
}
Write-Host ($script:Fehlschlaege.Count.ToString() + ' von ' + $script:Anzahl + ' TESTS FEHLGESCHLAGEN:') -ForegroundColor Red
foreach ($f in $script:Fehlschlaege) { Write-Host ('  - ' + $f) -ForegroundColor Red }
exit 1
