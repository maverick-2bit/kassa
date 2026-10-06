# =============================================================================
# Kassa POS — Leitstand (Windows): Status-Meldung der Box einrichten
#
# Bibliothek: enthält NUR Funktionen und hat beim Laden KEINE Nebenwirkung.
# Wird per Dot-Sourcing geladen von
#   - install.ps1 / install-offline.ps1   (Installer-Schritt „Leitstand")
#   - erstelle-offline-paket.ps1          (Bibliothek ins Offline-Paket legen)
#   - test-leitstand.ps1                  (Tests, ohne etwas zu verändern)
#
# Was der Schritt tut (Einstieg: Invoke-Leitstand):
#   1. leitstand.json lesen + prüfen  { "url": "https://…/api/v1/heartbeat", "token": "…" }
#      (NIE im Repo; das Token ist ein Geheimnis)
#   2. LEITSTAND_URL und LEITSTAND_TOKEN in die .env der Box schreiben — die Kassa im Container
#      braucht das Token zum Senden —, dazu den Rechnernamen und das Betriebssystem
#      (LEITSTAND_HOSTNAME / LEITSTAND_OS: im Container nicht ermittelbar)
#   Danach meldet die Kassa alle ~60 s ihren technischen Zustand an den Leitstand (ausgehend per
#   HTTPS; Einstellungen → System → Leitstand zeigt den Zustand und sendet eine Testmeldung).
#
# Sicherheit: Das Token erscheint in KEINER Ausgabe — jede Meldung läuft durch
# Maskiere-LeitstandGeheimnisse, Fehlermeldungen nennen nur Feldnamen, nie Werte. Die .env wird
# nur atomar ersetzt (temporäre Datei + Austausch), und vor dem Ersetzen wird geprüft, dass sich an
# allen übrigen Zeilen (MASTER_PASSPHRASE, JWT_SECRET, Datenbankpasswort …) nichts geändert hat.
# Ohne leitstand.json passiert nichts; vorhandene LEITSTAND_*-Werte der .env bleiben dann
# unangetastet. Fehler in diesem Schritt dürfen die Kassa-Installation nie abbrechen
# (Invoke-Leitstand wirft nicht, sondern liefert ein Ergebnisobjekt).
#
# Kompatibel mit Windows PowerShell 5.1 und PowerShell 7.
# =============================================================================

# Bewusst KEIN Set-StrictMode / $ErrorActionPreference auf Dateiebene: durch das
# Dot-Sourcing würde das in den Installer durchschlagen.

$script:LdGeheimnisse = @()

# Felder, die leitstand.json kennt (alles andere wird als Tippfehler gemeldet;
# Felder mit führendem „_" sind Kommentare und werden ignoriert)
$script:LdBekannteFelder = @('url', 'token')

# Die Schlüssel, die der Schritt in der .env verwaltet
$script:LdEnvSchluessel = @('LEITSTAND_URL', 'LEITSTAND_TOKEN', 'LEITSTAND_HOSTNAME', 'LEITSTAND_OS')
$script:LdEnvKopf = '# --- Leitstand (vom Installer eingetragen, siehe ops/DEPLOYMENT.md) ---'

# -----------------------------------------------------------------------------
# Ausgabe — alles läuft durch die Maskierung
# -----------------------------------------------------------------------------

function Maskiere-LeitstandGeheimnisse {
  # Ersetzt bekannte Geheimnisse und — als Sicherheitsnetz — die Werte typischer
  # Token-Schreibweisen durch ***.
  param([string]$Text, [string[]]$Geheimnisse = $script:LdGeheimnisse)
  if ([string]::IsNullOrEmpty($Text)) { return $Text }
  $t = $Text
  foreach ($g in @($Geheimnisse)) {
    if ($g -and $g.Length -ge 4) { $t = $t.Replace($g, '***') }
  }
  # Sicherheitsnetz: LEITSTAND_TOKEN=…, "token": "…", Bearer …  — auch wenn der Wert nicht in der Liste steht
  $t = [regex]::Replace($t, '(?i)(LEITSTAND_TOKEN\s*=\s*)("[^"]*"|''[^'']*''|\S+)', '${1}***')
  $t = [regex]::Replace($t, '(?i)("token"\s*:\s*")[^"]*(")', '${1}***${2}')
  $t = [regex]::Replace($t, '(?i)(Bearer\s+)[A-Za-z0-9._~+/=:-]+', '${1}***')
  return $t
}

function Ld-Schritt([string]$Text) { Write-Host ("`n==> " + (Maskiere-LeitstandGeheimnisse $Text)) -ForegroundColor Cyan }
function Ld-Ok([string]$Text)      { Write-Host ('    OK: ' + (Maskiere-LeitstandGeheimnisse $Text)) -ForegroundColor Green }
function Ld-Hinweis([string]$Text) { Write-Host ('    ' + (Maskiere-LeitstandGeheimnisse $Text)) -ForegroundColor Yellow }
function Ld-Warnung([string]$Text) { Write-Host ('    WARNUNG: ' + (Maskiere-LeitstandGeheimnisse $Text)) -ForegroundColor Yellow }
function Ld-Fehler([string]$Text)  { Write-Host ('    FEHLER: ' + (Maskiere-LeitstandGeheimnisse $Text)) -ForegroundColor Red }
function Ld-Zeile([string]$Text)   { Write-Host ('    ' + (Maskiere-LeitstandGeheimnisse $Text)) }

# -----------------------------------------------------------------------------
# Kleine, reine Funktionen (ohne Nebenwirkung — hier sitzen die Tests)
# -----------------------------------------------------------------------------

function Hole-LdFeld($Objekt, [string]$Name) {
  # Feld eines PSCustomObject oder $null — ohne Fehler bei fehlenden Feldern
  if ($null -eq $Objekt) { return $null }
  $p = $Objekt.PSObject.Properties[$Name]
  if ($null -eq $p) { return $null }
  return $p.Value
}

function Pruefe-LeitstandKonfig {
  # Prüft das aus leitstand.json gelesene Objekt und liefert
  #   @{ Konfig = <normalisiertes Objekt>; Fehler = string[]; Warnungen = string[] }
  # Meldungen enthalten NIE Werte der Felder — nur deren Namen.
  param($Roh, [string]$Verzeichnis = '.')

  $fehler = New-Object System.Collections.Generic.List[string]
  $warn   = New-Object System.Collections.Generic.List[string]

  if ($null -eq $Roh -or $Roh -isnot [System.Management.Automation.PSCustomObject]) {
    $fehler.Add('Die Datei muss ein JSON-Objekt { ... } enthalten.')
    return [pscustomobject]@{ Konfig = $null; Fehler = @($fehler); Warnungen = @($warn) }
  }

  foreach ($p in $Roh.PSObject.Properties) {
    if ($p.Name.StartsWith('_')) { continue }
    if ($script:LdBekannteFelder -notcontains $p.Name) {
      $warn.Add("Unbekanntes Feld '" + $p.Name + "' wird ignoriert (Tippfehler?).")
    }
    # Platzhalter aus leitstand.example.json, die niemand ersetzt hat
    if ($p.Value -is [string] -and $p.Value -match '(?i)ERSETZEN|BEISPIEL-') {
      $fehler.Add("Feld '" + $p.Name + "' enthält noch den Platzhalter aus der Beispieldatei — durch den echten Wert ersetzen.")
    }
  }

  function Text-Feld($name) {
    $w = Hole-LdFeld $Roh $name
    if ($null -eq $w) { return $null }
    if ($w -isnot [string]) { $fehler.Add("Feld '$name' muss Text sein."); return $null }
    $w = $w.Trim()
    if ($w -eq '') { return $null }
    return $w
  }

  # --- url ------------------------------------------------------------------------
  $url = Text-Feld 'url'
  $urlHost = $null
  if (-not $url) {
    if (-not ($fehler -match "Feld 'url'")) { $fehler.Add("Feld 'url' fehlt (Adresse der Status-Meldung, z. B. https://…/api/v1/heartbeat).") }
  } elseif ($url -notmatch '^https://') {
    $fehler.Add("Feld 'url' muss mit https:// beginnen (unverschlüsselt wird nichts gesendet).")
    $url = $null
  } elseif ($url.Length -gt 500 -or $url -notmatch '^https://[A-Za-z0-9._~:/?&=%+@,;!*()-]+$') {
    # Leerzeichen, Anführungszeichen, #, $ und \ machen in der .env (Docker Compose) Ärger
    $fehler.Add("Feld 'url' enthält unzulässige Zeichen oder ist zu lang.")
    $url = $null
  } else {
    $u = $null
    if (-not [Uri]::TryCreate($url, [UriKind]::Absolute, [ref]$u) -or $u.Scheme -ne 'https' -or [string]::IsNullOrEmpty($u.Host)) {
      $fehler.Add("Feld 'url' ist keine gültige https-Adresse.")
      $url = $null
    } elseif (-not [string]::IsNullOrEmpty($u.UserInfo)) {
      $fehler.Add("Feld 'url' darf keine Zugangsdaten (benutzer:passwort@) enthalten.")
      $url = $null
    } else {
      $urlHost = $u.Host
    }
  }

  # --- token ----------------------------------------------------------------------
  $token = Text-Feld 'token'
  $geheimnisse = New-Object System.Collections.Generic.List[string]
  if (-not $token) {
    if (-not ($fehler -match "Feld 'token'")) { $fehler.Add("Feld 'token' fehlt (das Token dieser Box im Leitstand).") }
  } elseif ($token -notmatch '^[A-Za-z0-9._~:+/=-]{8,512}$') {
    # Das Token geht über die .env in einen HTTP-Kopf: nur Zeichen, die dort ohne Anführungszeichen unverändert ankommen
    $fehler.Add("Feld 'token' hat ein unerwartetes Format (8–512 Zeichen aus Buchstaben, Ziffern und . _ ~ : + / = -).")
    $geheimnisse.Add($token)   # trotzdem nie ausgeben
    $token = $null
  } else {
    $geheimnisse.Add($token)
  }

  $konfig = [pscustomobject]@{
    Verzeichnis = $Verzeichnis
    Url         = $url
    UrlHost     = $urlHost
    Token       = $token
    Geheimnisse = @($geheimnisse | Where-Object { $_ })
  }
  return [pscustomobject]@{ Konfig = $konfig; Fehler = @($fehler); Warnungen = @($warn) }
}

function Lese-LeitstandKonfig {
  # Liest leitstand.json. Gibt NIE den Dateiinhalt oder Teile davon aus (das Token
  # steht darin) — auch nicht in Fehlermeldungen des JSON-Parsers.
  param([Parameter(Mandatory)][string]$Pfad)
  if (-not (Test-Path -LiteralPath $Pfad -PathType Leaf)) {
    return [pscustomobject]@{ Konfig = $null; Fehler = @('Konfigurationsdatei nicht gefunden: ' + $Pfad); Warnungen = @() }
  }
  $vollPfad = (Resolve-Path -LiteralPath $Pfad).ProviderPath
  $roh = $null
  try {
    $text = Get-Content -LiteralPath $vollPfad -Raw -Encoding UTF8
    $roh  = $text | ConvertFrom-Json
  } catch {
    return [pscustomobject]@{
      Konfig = $null
      Fehler = @('leitstand.json ist kein gültiges JSON (Komma, Anführungszeichen oder Klammer prüfen — am einfachsten in VS Code öffnen, dort wird die Stelle markiert).')
      Warnungen = @()
    }
  }
  $ergebnis = Pruefe-LeitstandKonfig -Roh $roh -Verzeichnis (Split-Path -Parent $vollPfad)
  if ($ergebnis.Konfig) { $script:LdGeheimnisse = @($ergebnis.Konfig.Geheimnisse) }
  return $ergebnis
}

function Bereinige-LeitstandRechnername {
  # Rechnername für LEITSTAND_HOSTNAME: Buchstaben, Ziffern, Punkt, Unterstrich, Bindestrich; höchstens 63 Zeichen.
  # Alles andere (Leerzeichen, Anführungszeichen, #, $ …) würde in der .env Ärger machen. Leer → $null.
  param([string]$Name)
  if ([string]::IsNullOrWhiteSpace($Name)) { return $null }
  $t = [regex]::Replace($Name.Trim(), '[^A-Za-z0-9._-]', '')
  if ($t.Length -gt 63) { $t = $t.Substring(0, 63) }
  if ([string]::IsNullOrEmpty($t)) { return $null }
  return $t
}

function Zerlege-LeitstandEnvText {
  # Zerlegt einen Text in Zeilen UND ihre Zeilenenden (jede Zeile behält ihr eigenes: CRLF/LF).
  # Rückgabe: Liste von @{ Text; Ende } — die letzte Zeile hat Ende '' (kein abschließender Umbruch)
  param([string]$Text)
  $teile = [regex]::Split($Text, '(\r?\n)')
  $zeilen = New-Object System.Collections.Generic.List[object]
  for ($i = 0; $i -lt $teile.Length; $i += 2) {
    $ende = ''
    if ($i + 1 -lt $teile.Length) { $ende = $teile[$i + 1] }
    $zeilen.Add([pscustomobject]@{ Text = $teile[$i]; Ende = $ende })
  }
  # Ein Text, der mit Umbruch endet, liefert eine leere letzte „Zeile" ohne Ende — die gehört nicht dazu
  if ($zeilen.Count -gt 0 -and $zeilen[$zeilen.Count - 1].Text -eq '' -and $zeilen[$zeilen.Count - 1].Ende -eq '') {
    $zeilen.RemoveAt($zeilen.Count - 1)
  }
  return ,$zeilen
}

function Baue-LeitstandEnvText {
  # Reine Funktion: setzt/ergänzt LEITSTAND_*-Schlüssel in einem .env-Text.
  #   $Werte: geordnete Hashtable  SCHLÜSSEL → @{ Wert = '…'; NurWennFehlt = $true|$false }
  #   - vorhandene Zeile (auch mehrfach, auch mit „export ") → Wert ersetzen (oder bei NurWennFehlt behalten)
  #   - fehlt der Schlüssel → am Ende ergänzen (unter einer Kopfzeile, mit Leerzeile davor)
  #   - ausgekommentierte Zeilen (# LEITSTAND_URL=…) zählen NICHT als vorhanden
  #   - alle anderen Zeilen bleiben Byte für Byte erhalten, jede mit ihrem eigenen Zeilenende
  # Rückgabe: @{ Text; Aenderungen = @(@{ Schluessel; Art }) }  Art: hinzugefuegt | aktualisiert | unveraendert | behalten
  param([string]$EnvText, $Werte)

  $zeilen = Zerlege-LeitstandEnvText -Text $(if ($null -eq $EnvText) { '' } else { $EnvText })
  $eol = "`n"
  foreach ($z in $zeilen) { if ($z.Ende -eq "`r`n") { $eol = "`r`n"; break } elseif ($z.Ende -eq "`n") { $eol = "`n"; break } }

  $aenderungen = New-Object System.Collections.Generic.List[object]
  $gefunden = @{}
  foreach ($schluessel in $Werte.Keys) {
    $wert = [string]$Werte[$schluessel].Wert
    $nurWennFehlt = [bool]$Werte[$schluessel].NurWennFehlt
    $muster = '^\s*(?:export\s+)?' + [regex]::Escape($schluessel) + '\s*=(.*)$'
    $gesehen = $false
    $geaendert = $false
    foreach ($z in $zeilen) {
      $m = [regex]::Match($z.Text, $muster)
      if (-not $m.Success) { continue }
      $gesehen = $true
      if ($nurWennFehlt) { continue }
      $aktuell = $m.Groups[1].Value.Trim()
      if ($aktuell.Length -ge 2 -and (($aktuell.StartsWith('"') -and $aktuell.EndsWith('"')) -or ($aktuell.StartsWith("'") -and $aktuell.EndsWith("'")))) {
        $aktuell = $aktuell.Substring(1, $aktuell.Length - 2)
      }
      # Gleicher Wert (auch in anderer Schreibweise: Anführungszeichen, Leerzeichen): die Zeile bleibt, wie sie ist
      if ($aktuell -ceq $wert) { continue }
      $z.Text = $schluessel + '=' + $wert
      $geaendert = $true
    }
    $gefunden[$schluessel] = $gesehen
    if ($gesehen) {
      $aenderungen.Add([pscustomobject]@{ Schluessel = $schluessel; Art = $(if ($nurWennFehlt) { 'behalten' } elseif ($geaendert) { 'aktualisiert' } else { 'unveraendert' }) })
    }
  }

  # Fehlende Schlüssel ergänzen
  $fehlende = @($Werte.Keys | Where-Object { -not $gefunden[$_] })
  if ($fehlende.Count -gt 0) {
    # Letzte Zeile ohne Umbruch? Dann erst abschließen
    if ($zeilen.Count -gt 0 -and $zeilen[$zeilen.Count - 1].Ende -eq '') { $zeilen[$zeilen.Count - 1].Ende = $eol }
    $kopfDa = $false
    foreach ($z in $zeilen) { if ($z.Text.Trim() -ceq $script:LdEnvKopf) { $kopfDa = $true; break } }
    if (-not $kopfDa) {
      if ($zeilen.Count -gt 0 -and $zeilen[$zeilen.Count - 1].Text.Trim() -ne '') { $zeilen.Add([pscustomobject]@{ Text = ''; Ende = $eol }) }
      $zeilen.Add([pscustomobject]@{ Text = $script:LdEnvKopf; Ende = $eol })
    }
    foreach ($schluessel in $fehlende) {
      $zeilen.Add([pscustomobject]@{ Text = ($schluessel + '=' + [string]$Werte[$schluessel].Wert); Ende = $eol })
      $aenderungen.Add([pscustomobject]@{ Schluessel = $schluessel; Art = 'hinzugefuegt' })
    }
  }

  $sb = New-Object System.Text.StringBuilder
  foreach ($z in $zeilen) { [void]$sb.Append($z.Text).Append($z.Ende) }
  return [pscustomobject]@{ Text = $sb.ToString(); Aenderungen = $aenderungen.ToArray() }   # (@($liste) mit List[object] löst in PowerShell 7 einen Binder-Fehler aus)
}

function Pruefe-LeitstandEnvUnveraendert {
  # Sicherheitsnetz vor dem Ersetzen der .env: alle Zeilen außer den vom Schritt verwalteten
  # (LEITSTAND_*-Schlüssel und Kopfzeile) müssen vorher und nachher gleich sein — in gleicher Reihenfolge.
  param([string]$Vorher, [string]$Nachher)
  $filter = {
    param($text)
    $liste = New-Object System.Collections.Generic.List[string]
    foreach ($z in (Zerlege-LeitstandEnvText -Text $text)) {
      $t = $z.Text
      if ($t.Trim() -ceq $script:LdEnvKopf) { continue }
      if ($t -match '^\s*(?:export\s+)?LEITSTAND_(?:URL|TOKEN|HOSTNAME|OS)\s*=') { continue }
      $liste.Add($t)
    }
    # Leerzeilen am Ende zählen nicht (der Schritt hängt vor seinem Block eine Leerzeile an)
    while ($liste.Count -gt 0 -and $liste[$liste.Count - 1].Trim() -eq '') { $liste.RemoveAt($liste.Count - 1) }
    return ,$liste
  }
  $a = & $filter $Vorher
  $b = & $filter $Nachher
  if ($a.Count -ne $b.Count) { return $false }
  for ($i = 0; $i -lt $a.Count; $i++) { if ($a[$i] -cne $b[$i]) { return $false } }
  return $true
}

# -----------------------------------------------------------------------------
# Zugriff auf das System (Dateien)
# -----------------------------------------------------------------------------

function Lese-LeitstandEnvDatei {
  # .env als Text (UTF-8, eine BOM wird abgestreift) — $null, wenn nicht lesbar
  param([string]$Pfad)
  try {
    if (-not (Test-Path -LiteralPath $Pfad -PathType Leaf)) { return $null }
    return [System.IO.File]::ReadAllText($Pfad, (New-Object System.Text.UTF8Encoding($false)))
  } catch { return $null }
}

function Schreibe-LeitstandEnv {
  # Trägt die Werte in die .env ein: Text bauen → prüfen, dass nichts anderes sich ändert →
  # in eine temporäre Datei neben der .env schreiben → atomar austauschen. Ist nichts zu ändern,
  # wird die Datei NICHT angefasst. Wirft nie; liefert @{ Erfolg; Geaendert; Aenderungen; Fehler }.
  param([Parameter(Mandatory)][string]$EnvDatei, [Parameter(Mandatory)]$Werte)
  $erg = [pscustomobject]@{ Erfolg = $false; Geaendert = $false; Aenderungen = @(); Fehler = '' }
  $tmp = $EnvDatei + '.leitstand.tmp'
  try {
    $vorher = Lese-LeitstandEnvDatei -Pfad $EnvDatei
    if ($null -eq $vorher) { $erg.Fehler = 'Die .env wurde nicht gefunden oder ist nicht lesbar: ' + $EnvDatei; return $erg }

    $bau = Baue-LeitstandEnvText -EnvText $vorher -Werte $Werte
    $erg.Aenderungen = @($bau.Aenderungen)
    if ($bau.Text -ceq $vorher) { $erg.Erfolg = $true; return $erg }          # nichts zu tun: Datei bleibt unberührt

    if (-not (Pruefe-LeitstandEnvUnveraendert -Vorher $vorher -Nachher $bau.Text)) {
      $erg.Fehler = 'Interner Fehler: die .env würde sich an anderen Stellen ändern — es wurde NICHTS geschrieben.'
      return $erg
    }

    [System.IO.File]::WriteAllText($tmp, $bau.Text, (New-Object System.Text.UTF8Encoding($false)))
    # Gegenprobe: die geschriebene Datei ist genau der geprüfte Text
    if ((Lese-LeitstandEnvDatei -Pfad $tmp) -cne $bau.Text) {
      $erg.Fehler = 'Die temporäre .env konnte nicht fehlerfrei geschrieben werden — die bestehende .env blieb unverändert.'
      return $erg
    }
    try {
      # File.Replace übernimmt Rechte und Attribute der bestehenden Datei
      [System.IO.File]::Replace($tmp, $EnvDatei, $null)
    } catch {
      Move-Item -LiteralPath $tmp -Destination $EnvDatei -Force
    }
    $erg.Geaendert = $true
    $erg.Erfolg = $true
    return $erg
  } catch {
    $erg.Fehler = 'Die .env konnte nicht geschrieben werden (Schreibschutz? Datei gesperrt?).'
    return $erg
  } finally {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
  }
}

# -----------------------------------------------------------------------------
# Einstieg
# -----------------------------------------------------------------------------

function Invoke-Leitstand {
  # Führt den Leitstand-Schritt aus (oder zeigt im Trockenlauf nur den Plan).
  # WIRFT NIE: Fehler hier dürfen die Kassa-Installation nicht abbrechen.
  # Liefert @{ Ausgefuehrt; Erfolg; Geaendert; Meldung }.
  #
  # Idempotent: gleiche Konfiguration → die .env bleibt unberührt („unverändert"); eine neue URL oder ein
  # neues Token ersetzt die alten Werte. LEITSTAND_HOSTNAME wird nur eingetragen, wenn er fehlt (eine von
  # Hand geänderte Angabe bleibt); LEITSTAND_OS spiegelt immer das Betriebssystem des Installers.
  param(
    [Parameter(Mandatory)][string]$KonfigPfad,
    [Parameter(Mandatory)][string]$Ziel,
    [string]$Os = 'windows',
    [string]$Rechnername = '',
    [switch]$Trockenlauf
  )

  $ergebnis = [pscustomobject]@{ Ausgefuehrt = $false; Erfolg = $false; Geaendert = $false; Meldung = '' }
  $nachholen = 'Nachholen: Installer erneut ausführen (siehe ops/DEPLOYMENT.md, Abschnitt Leitstand).'
  try {
    Ld-Schritt ('Leitstand (Status-Meldung)' + $(if ($Trockenlauf) { ' — TROCKENLAUF, es wird nichts verändert' } else { '' }))

    $gelesen = Lese-LeitstandKonfig -Pfad $KonfigPfad
    foreach ($w in $gelesen.Warnungen) { Ld-Warnung $w }
    if ($gelesen.Fehler.Count -gt 0 -or -not $gelesen.Konfig) {
      foreach ($f in $gelesen.Fehler) { Ld-Fehler $f }
      Ld-Hinweis ('Die Kassa wird trotzdem installiert. ' + $nachholen)
      $ergebnis.Meldung = 'Konfiguration fehlerhaft'
      return $ergebnis
    }
    $konfig = $gelesen.Konfig
    $ergebnis.Ausgefuehrt = $true

    $name = $Rechnername
    if ([string]::IsNullOrWhiteSpace($name)) { $name = $env:COMPUTERNAME }
    if ([string]::IsNullOrWhiteSpace($name)) { try { $name = [System.Net.Dns]::GetHostName() } catch { $name = '' } }
    $hostname = Bereinige-LeitstandRechnername -Name $name
    $osWert = $Os.Trim().ToLowerInvariant()
    if (@('windows', 'linux', 'andere') -notcontains $osWert) { $osWert = 'andere' }

    $werte = [ordered]@{
      'LEITSTAND_URL'   = @{ Wert = $konfig.Url;   NurWennFehlt = $false }
      'LEITSTAND_TOKEN' = @{ Wert = $konfig.Token; NurWennFehlt = $false }
    }
    if ($hostname) { $werte['LEITSTAND_HOSTNAME'] = @{ Wert = $hostname; NurWennFehlt = $true } }
    $werte['LEITSTAND_OS'] = @{ Wert = $osWert; NurWennFehlt = $false }

    $envDatei = Join-Path $Ziel '.env'
    Ld-Zeile ('Konfiguration:  ' + $konfig.Verzeichnis + '  (Token wird nie angezeigt)')
    Ld-Zeile ('Leitstand:      ' + $konfig.UrlHost)
    Ld-Zeile ('Ziel:           ' + $envDatei)

    if ($Trockenlauf) {
      Ld-Zeile 'Geplante Schritte:'
      $vorhanden = Lese-LeitstandEnvDatei -Pfad $envDatei
      if ($null -ne $vorhanden) {
        $plan = Baue-LeitstandEnvText -EnvText $vorhanden -Werte $werte
        $i = 0
        foreach ($a in $plan.Aenderungen) {
          $i++
          $anzeige = $(if ($a.Schluessel -eq 'LEITSTAND_TOKEN') { 'LEITSTAND_TOKEN=***' } else { $a.Schluessel + '=' + [string]$werte[$a.Schluessel].Wert })
          $was = switch ($a.Art) { 'hinzugefuegt' { 'ergänzen' } 'aktualisiert' { 'ersetzen' } 'unveraendert' { 'unverändert lassen' } default { 'behalten (bleibt wie eingetragen)' } }
          Ld-Zeile ('  ' + $i + '. in der .env ' + $was + ': ' + $anzeige)
        }
      } else {
        $i = 0
        foreach ($k in $werte.Keys) {
          $i++
          $anzeige = $(if ($k -eq 'LEITSTAND_TOKEN') { 'LEITSTAND_TOKEN=***' } else { $k + '=' + [string]$werte[$k].Wert })
          Ld-Zeile ('  ' + $i + '. in die .env eintragen: ' + $anzeige)
        }
        Ld-Zeile '     (die .env entsteht erst bei der Installation; hier wurde keine gefunden)'
      }
      Ld-Zeile '  Die Kassa meldet danach alle ~60 s an den Leitstand (Einstellungen → System → Leitstand).'
      Ld-Ok 'Trockenlauf beendet — es wurde nichts verändert.'
      $ergebnis.Erfolg = $true
      $ergebnis.Meldung = 'Trockenlauf'
      return $ergebnis
    }

    $schreib = Schreibe-LeitstandEnv -EnvDatei $envDatei -Werte $werte
    if (-not $schreib.Erfolg) {
      Ld-Fehler $schreib.Fehler
      Ld-Hinweis ('Die Kassa wird trotzdem installiert. ' + $nachholen)
      $ergebnis.Meldung = 'Schreiben fehlgeschlagen'
      return $ergebnis
    }
    $ergebnis.Erfolg = $true
    $ergebnis.Geaendert = [bool]$schreib.Geaendert
    $ergebnis.Meldung = $(if ($schreib.Geaendert) { 'eingetragen' } else { 'unverändert' })
    if ($schreib.Geaendert) {
      $neu = @($schreib.Aenderungen | Where-Object { $_.Art -eq 'hinzugefuegt' }).Count
      $akt = @($schreib.Aenderungen | Where-Object { $_.Art -eq 'aktualisiert' }).Count
      Ld-Ok ('Leitstand in der .env eingetragen (' + $(if ($akt -gt 0 -and $neu -eq 0) { 'aktualisiert' } elseif ($akt -gt 0) { 'neu bzw. aktualisiert' } else { 'neu' }) + ') — die Kassa meldet nach dem Start an ' + $konfig.UrlHost)
    } else {
      Ld-Ok 'Leitstand war schon so eingetragen — die .env bleibt unverändert'
    }
    Ld-Hinweis 'Kontrolle nach dem Start: Einstellungen → System → Leitstand → „Testmeldung senden".'
    return $ergebnis
  } catch {
    Ld-Fehler 'Leitstand nicht eingerichtet (unerwarteter Fehler).'
    Ld-Hinweis ('Die Kassa wird trotzdem installiert. ' + $nachholen)
    $ergebnis.Meldung = 'Fehler'
    return $ergebnis
  }
}

# -----------------------------------------------------------------------------
# Anbindung an die Installer (install.ps1 / install-offline.ps1)
# -----------------------------------------------------------------------------

function Finde-LeitstandKonfig {
  # Wo liegt leitstand.json? Ausdrücklich angegebener Pfad → neben dem Installer →
  # im aktuellen Ordner. $null, wenn nirgends.
  param([string]$Pfad = '', [string]$InstallerOrdner = '')
  if ($Pfad) { return $Pfad }
  foreach ($ordner in @($InstallerOrdner, (Get-Location).Path)) {
    if (-not $ordner) { continue }
    $kandidat = Join-Path $ordner 'leitstand.json'
    if (Test-Path -LiteralPath $kandidat -PathType Leaf) { return $kandidat }
  }
  return $null
}
