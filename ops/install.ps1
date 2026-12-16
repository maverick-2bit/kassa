# =============================================================================
# Kassa POS — Windows-Installer (Docker Desktop)
#
# Installiert bzw. aktualisiert die komplette Kassa auf einem Windows-PC:
#   1. prüft Docker Desktop
#   2. lädt den aktuellen Code von GitHub (ZIP, kein Git nötig)
#   3. erzeugt beim ersten Lauf die .env mit sicheren Zufalls-Secrets
#   4. baut + startet alle Container (docker compose up -d --build)
#   5. öffnet die Windows-Firewall für die Geräte im LAN
#   6. zeigt die Geräte-URLs an
#   (optional) richtet die Fernwartung ein: TeamViewer Host still installieren und
#   dem eigenen TeamViewer-Konto zuordnen — nur mit fernwartung.json, siehe
#   ops/DEPLOYMENT.md, Abschnitt „Fernwartung (TeamViewer Host)"
#   Schützt vor ungeplanten BIOS- und Treiber-Updates über Windows Update und prüft
#   auf HP-PCs die BIOS-Einstellungen (ops/pc-firmware.ps1, ops/DEPLOYMENT.md Abschnitt 9c)
#
# Aufruf (PowerShell ALS ADMINISTRATOR, EINE Zeile — umgeht Execution-Policy-
# und TLS-Stolpersteine frischer Windows-Installationen; holt den Installer des NEUESTEN RELEASES, nicht der master-Spitze):
#   Set-ExecutionPolicy Bypass -Scope Process -Force; [Net.ServicePointManager]::SecurityProtocol = 3072; $t = (Invoke-RestMethod 'https://api.github.com/repos/maverick-2bit/kassa/git/matching-refs/tags/v').ref | Where-Object { $_ -match '^refs/tags/v\d+\.\d+\.\d+$' } | ForEach-Object { $_ -replace '^refs/tags/','' } | Sort-Object { [version]$_.Substring(1) } | Select-Object -Last 1; iwr "https://raw.githubusercontent.com/maverick-2bit/kassa/$t/ops/install.ps1" -OutFile "$env:TEMP\kassa-install.ps1" -UseBasicParsing; & "$env:TEMP\kassa-install.ps1"
#
# Installiert wird das neueste RELEASE (Git-Tag vX.Y.Z), nie die Spitze von master. Der Installer prüft die Signatur
# nicht — das tut der In-App-Updater bei jedem späteren Update (ops/updater/updater.sh, ops/DEPLOYMENT.md Abschnitt 11);
# die Erstinstallation vertraut GitHub per TLS.
#
# Erneut ausführen = Update (Code neu laden + Container neu bauen; .env und
# alle Daten/Volumes bleiben unangetastet).
#
# Kompatibel mit Windows PowerShell 5.1 (Standard auf Windows 10/11).
# =============================================================================

param(
  # Installationsverzeichnis
  [string]$Ziel = 'C:\kassa-pos',
  # Ein bestimmtes Release statt des neuesten (z. B. v0.8.91 oder 0.8.91)
  [string]$Version = '',
  # NUR für Entwicklung/Tests: Stand dieses Branches statt eines Releases (ungeprüft!)
  [string]$Branch = '',
  # Nur Code + .env vorbereiten, Docker/Firewall überspringen (Testlauf)
  [switch]$OhneDocker,

  # ── Fernwartung (TeamViewer Host) — optional, siehe ops/DEPLOYMENT.md ──────
  # Läuft, sobald eine fernwartung.json gefunden wird (neben diesem Installer,
  # neben Kassa-Setup.cmd oder im aktuellen Ordner) oder -Fernwartung gesetzt ist.
  # Pfad zur fernwartung.json (Standard: wird gesucht)
  [string]$FernwartungKonfig = '',
  # Gerätename in der TeamViewer-Liste (Standard: Rückfrage bzw. Computername)
  [string]$FernwartungName = '',
  # Schritt erzwingen (auch zusammen mit -OhneDocker) und fehlende Konfiguration melden
  [switch]$Fernwartung,
  # Fernwartungs-Schritt überspringen
  [switch]$OhneFernwartung,
  # Bereits zugeordnetes Gerät erneut zuordnen (--reassign; ersetzt Zuordnung, Manager, Richtlinien)
  [switch]$FernwartungNeuZuordnen,

  # ── Kartenbrücke (RKSV-Signaturkarte im Stick) — siehe ops/kartenbruecke/LIES-MICH.md ──
  # Eine eingerichtete Brücke wird bei jedem Lauf aktualisiert. Neu einrichten ohne Rückfrage:
  [switch]$Kartenbruecke,
  # Kartenbrücken-Schritt überspringen
  [switch]$OhneKartenbruecke,
  # BIOS-/Treiber-Update-Schutz überspringen (ops/pc-firmware.ps1)
  [switch]$OhneFirmwareSchutz,
  # NUR die geplanten Fernwartungs-Schritte anzeigen (Token maskiert) — tut sonst nichts
  [switch]$Trockenlauf
)

$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'   # schnellere Downloads in PS 5.1

# TLS 1.2 erzwingen — ältere PowerShell-5.1-Setups verhandeln sonst kein
# GitHub-HTTPS ("Could not create SSL/TLS secure channel").
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
} catch { }

function Schritt([string]$Text)  { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Ok([string]$Text)       { Write-Host "    OK: $Text" -ForegroundColor Green }
function Hinweis([string]$Text)  { Write-Host "    $Text" -ForegroundColor Yellow }
function Fehler([string]$Text)   { Write-Host "FEHLER: $Text" -ForegroundColor Red }

# Alle Release-Tags (vX.Y.Z) von GitHub → das neueste (zahlenweise: v0.8.100 > v0.8.99); $null, wenn keins erreichbar ist
function Finde-NeuestesRelease {
  try {
    $refs = Invoke-RestMethod -UseBasicParsing -Headers @{ 'User-Agent' = 'kassa-installer' } -Uri 'https://api.github.com/repos/maverick-2bit/kassa/git/matching-refs/tags/v'
  } catch { return $null }
  $tags = @($refs | ForEach-Object { $_.ref } | Where-Object { $_ -match '^refs/tags/v\d+\.\d+\.\d+$' } | ForEach-Object { $_ -replace '^refs/tags/', '' })
  if ($tags.Count -eq 0) { return $null }
  return ($tags | Sort-Object { [version]$_.Substring(1) } | Select-Object -Last 1)
}

# Welcher Stand wird installiert? Setzt $script:Ref (Tag bzw. Branch) und $script:ZipUrl; $false = kein Release gefunden
$script:Ref = $null
$script:ZipUrl = $null
function Bestimme-Ref {
  if ($script:Ref) { return $true }
  if ($Branch) {
    $script:Ref = $Branch
    $script:ZipUrl = "https://github.com/maverick-2bit/kassa/archive/refs/heads/$Branch.zip"
    Hinweis "ACHTUNG: Entwicklungsstand des Branches '$Branch' — ungeprüft, nicht für Kunden-Kassen."
    return $true
  }
  if ($Version) { $tag = $(if ($Version.StartsWith('v')) { $Version } else { 'v' + $Version }) } else { $tag = Finde-NeuestesRelease }
  if (-not $tag -or $tag -notmatch '^v\d+\.\d+\.\d+$') { return $false }
  $script:Ref = $tag
  $script:ZipUrl = "https://github.com/maverick-2bit/kassa/archive/refs/tags/$tag.zip"
  return $true
}

# Kryptografisch sicheres Hex-Secret (PS-5.1-kompatibel)
function Neues-Secret([int]$Bytes) {
  $b = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($b)
  $rng.Dispose()
  return ($b | ForEach-Object { $_.ToString('x2') }) -join ''
}

# Installationsordner nur für SYSTEM, Administratoren und den installierenden Benutzer zugänglich machen.
#
# Ein Ordner direkt unter C:\ erbt "Authentifizierte Benutzer: Ändern". Im Installationsordner liegen die
# .env (JWT_SECRET, MASTER_PASSPHRASE, Datenbank-Passwort) und ops\updater\updater.sh — das Skript läuft im
# Update-Dienst als Root mit Zugriff auf den Docker-Socket. Mit dieser Vererbung konnte jedes lokale
# Windows-Konto (Kollegen-Login, Gastkonto) die Geheimnisse lesen oder das Skript ändern und damit Root im
# Docker-Unterbau werden.
#
# Docker Desktop läuft unter dem installierenden Benutzer (Autostart-Eintrag in dessen HKCU) und liest den Ordner
# in SEINEM Namen — ohne ausdrücklichen Eintrag für dieses Konto verlöre Docker den Zugriff: Die Gruppe
# "Administratoren" zählt in einem nicht erhöhten Prozess nicht (UAC), "docker compose" in einer normalen
# PowerShell käme nicht mehr an die Compose-Datei. Darum: SYSTEM + Administratoren (voll) + dieses Konto (ändern).
# Berechtigungen als SID statt als Name ("Administratoren" heißt je nach Windows-Sprache anders).
#
# Läuft bei jedem Aufruf (Installation UND Update) und VOR dem Kopieren: der Code und die .env erben die
# Rechte dann von Anfang an. Bestehende Dateien früherer Installationen werden auf die neue Vererbung gesetzt.
function Finde-InteraktivenBenutzerSid {
  # Wird der Installer als SYSTEM gestartet (Fernwartungsskript), ist der Benutzer an der Konsole der richtige
  try {
    $name = (Get-CimInstance Win32_ComputerSystem).UserName
    if ($name) { return (New-Object Security.Principal.NTAccount($name)).Translate([Security.Principal.SecurityIdentifier]).Value }
  } catch { }
  return $null
}

function Schuetze-Installationsordner([string]$Ordner) {
  try {
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if ($sid -eq 'S-1-5-18') { $sid = Finde-InteraktivenBenutzerSid }
    if (-not $sid) {
      Hinweis 'Kein angemeldeter Benutzer gefunden — die Rechte des Installationsordners bleiben unverändert (Docker Desktop läuft unter einem Benutzer und braucht Zugriff).'
      return
    }
    & icacls.exe $Ordner /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' ('*' + $sid + ':(OI)(CI)M') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw ('icacls meldet Code ' + $LASTEXITCODE) }
    # Bestehende Inhalte (Update einer älteren Installation) auf die Vererbung des Ordners zurücksetzen.
    # Ein leerer Ordner (Erstinstallation) meldet hier "keine Dateien" — kein Fehler.
    & icacls.exe (Join-Path $Ordner '*') /reset /T /C /Q 2>&1 | Out-Null
    $global:LASTEXITCODE = 0
    Ok 'Installationsordner geschützt: nur SYSTEM, Administratoren und dieses Benutzerkonto haben Zugriff'
  } catch {
    $global:LASTEXITCODE = 0
    Hinweis ('Die Zugriffsrechte des Installationsordners konnten nicht beschränkt werden: ' + $_.Exception.Message)
    Hinweis 'Die Kassa läuft trotzdem. Nachholen: Kassa-Setup erneut ausführen.'
  }
}

# Fernwartungs-Bibliothek (ops\fernwartung.ps1) finden: neben diesem Skript (Checkout),
# im bereits gespiegelten Code, sonst direkt von GitHub (der Installer läuft über
# Kassa-Setup.cmd allein aus %TEMP%). Gibt den Pfad zurück oder $null — NIE fatal.
function Finde-FernwartungBibliothek {
  $kandidaten = @()
  if ($PSScriptRoot) { $kandidaten += (Join-Path $PSScriptRoot 'fernwartung.ps1') }
  $kandidaten += (Join-Path $Ziel 'ops\fernwartung.ps1')
  foreach ($k in $kandidaten) { if (Test-Path -LiteralPath $k -PathType Leaf) { return $k } }
  try {
    if (-not (Bestimme-Ref)) { return $null }
    $datei = Join-Path $env:TEMP 'kassa-fernwartung.ps1'
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/maverick-2bit/kassa/$($script:Ref)/ops/fernwartung.ps1" -OutFile $datei -UseBasicParsing
    return $datei
  } catch { return $null }
}

Write-Host ''
Write-Host '=============================================' -ForegroundColor Cyan
Write-Host ' Kassa POS — Installation / Update (Windows)' -ForegroundColor Cyan
Write-Host '=============================================' -ForegroundColor Cyan

# ── Trockenlauf: NUR die geplanten Fernwartungs-Schritte zeigen, nichts verändern ─
if ($Trockenlauf) {
  Hinweis 'Trockenlauf: Es wird nichts installiert oder verändert — die Kassa-Installation selbst'
  Hinweis 'wird nicht simuliert, angezeigt werden nur die Schritte der Fernwartung.'
  $fwLib = Finde-FernwartungBibliothek
  if (-not $fwLib) { Fehler 'Fernwartungs-Bibliothek (ops\fernwartung.ps1) nicht gefunden und nicht ladbar.'; exit 1 }
  . $fwLib
  $fwKonfigPfad = Finde-FernwartungKonfig -Pfad $FernwartungKonfig -InstallerOrdner $PSScriptRoot
  if (-not $fwKonfigPfad) { Fehler 'Keine fernwartung.json gefunden (neben dem Installer legen oder -FernwartungKonfig <Pfad> angeben).'; exit 1 }
  $fwErgebnis = Invoke-FernwartungImInstaller -KonfigPfad $fwKonfigPfad -Name $FernwartungName -NeuZuordnen:$FernwartungNeuZuordnen -Trockenlauf
  if ($fwErgebnis.Erfolg) { exit 0 } else { exit 1 }
}

# ── 0. Administrator? (für Firewall-Regeln nötig) ────────────────────────────
$istAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
            ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $istAdmin -and -not $OhneDocker) {
  Fehler 'Bitte PowerShell ALS ADMINISTRATOR starten (Rechtsklick -> "Als Administrator ausführen").'
  exit 1
}

# ── 1. Docker Desktop prüfen / installieren / starten (vollautomatisch) ──────

$desktopExe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'

function Docker-Laeuft {
  try { docker info *> $null; return ($LASTEXITCODE -eq 0) } catch { return $false }
}

# Windows-Autostart für Docker Desktop setzen (das ist derselbe Mechanismus,
# den der Schalter "Start Docker Desktop when you sign in" verwendet) und die
# Docker-Desktop-Einstellung spiegeln, damit der Schalter in der UI an ist.
function Aktiviere-DockerAutostart {
  if (-not (Test-Path $desktopExe)) { return }
  New-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' `
    -Name 'Docker Desktop' -Value ('"' + $desktopExe + '"') -PropertyType String -Force | Out-Null
  foreach ($datei in @("$env:APPDATA\Docker\settings-store.json", "$env:APPDATA\Docker\settings.json")) {
    if (Test-Path $datei) {
      try {
        $json = Get-Content -Raw $datei | ConvertFrom-Json
        if ($json.PSObject.Properties.Name -contains 'AutoStart')      { $json.AutoStart = $true }
        elseif ($json.PSObject.Properties.Name -contains 'autoStart')  { $json.autoStart = $true }
        else { $json | Add-Member -NotePropertyName 'AutoStart' -NotePropertyValue $true -Force }
        $json | ConvertTo-Json -Depth 20 | Set-Content -Path $datei -Encoding utf8
      } catch { }
    }
  }
  Ok 'Autostart für Docker Desktop aktiviert (startet künftig mit Windows)'
}

# Docker Desktop starten und warten, bis die Engine antwortet.
function Starte-DockerDesktop([int]$MaxSekunden) {
  Hinweis 'Starte Docker Desktop — die Engine braucht beim ersten Mal einige Minuten …'
  Start-Process $desktopExe | Out-Null
  $bisher = 0
  while ($bisher -lt $MaxSekunden) {
    Start-Sleep -Seconds 5
    $bisher += 5
    if (Docker-Laeuft) { return $true }
  }
  return $false
}

if (-not $OhneDocker) {
  Schritt 'Prüfe Docker Desktop'

  if (-not (Docker-Laeuft)) {

    # 1a. Voraussetzungen: Docker Desktop (WSL2-Backend) braucht CPU-Virtualisierung
    #     (BIOS) und WSL2 — fehlt eines, würde der Start unten minutenlang warten und
    #     dann mit irreführender Meldung abbrechen. Deshalb hier prüfen, auch wenn
    #     Docker Desktop selbst schon installiert ist.
    $virtOk = $true
    try {
      $virtOk = [bool](Get-CimInstance Win32_ComputerSystem).HypervisorPresent -or
                [bool](Get-CimInstance Win32_Processor | Select-Object -First 1).VirtualizationFirmwareEnabled
    } catch { }   # Prüfung nicht möglich → nicht blockieren
    if (-not $virtOk) {
      Fehler 'CPU-Virtualisierung ist im BIOS/UEFI deaktiviert — Docker Desktop kann so nicht starten.'
      Hinweis 'Einmalig im BIOS aktivieren:'
      Hinweis '  1. PC neu starten und ins BIOS/UEFI gehen (beim Einschalten F2, F1, F10 oder Entf drücken)'
      Hinweis '  2. Einstellung einschalten:  AMD-PC: "SVM Mode"    Intel-PC: "Intel VT-x" / "Virtualization Technology"'
      Hinweis '     (meist unter "Advanced", "CPU Configuration" oder "Security")'
      Hinweis '  3. Speichern und beenden (meist F10) — Windows startet normal'
    }

    $wslOk = $false
    try { wsl.exe --status *> $null; if ($LASTEXITCODE -eq 0) { $wslOk = $true } } catch { }
    if (-not $wslOk) {
      Schritt 'Aktiviere WSL2 (Windows-Subsystem — Voraussetzung für Docker Desktop, einmalig)'
      wsl.exe --install --no-distribution
      if ($LASTEXITCODE -ne 0) {
        Fehler 'WSL2-Installation fehlgeschlagen — Internetverbindung prüfen und Kassa-Setup.cmd erneut ausführen.'
        exit 1
      }
      Ok 'WSL2 installiert — wird mit dem nächsten Neustart aktiv'
    }

    if (-not $virtOk -or -not $wslOk) {
      Write-Host ''
      Hinweis '>>> NEUSTART ERFORDERLICH. Danach Kassa-Setup.cmd erneut doppelklicken — <<<'
      Hinweis '>>> die Installation läuft dann automatisch weiter.                       <<<'
      if (-not $virtOk) { exit 1 } else { exit 0 }
    }

    # 1b. Noch gar nicht installiert → automatisch installieren
    if (-not (Test-Path $desktopExe)) {
      Hinweis 'Docker Desktop ist nicht installiert.'
      $antwort = 'j'
      try { $antwort = Read-Host 'Docker Desktop jetzt automatisch installieren? (J/n)' } catch { }
      if ($antwort -match '^[nN]') {
        Hinweis 'Abgebrochen. Manuelle Installation:  winget install -e --id Docker.DockerDesktop'
        exit 1
      }

      Schritt 'Installiere Docker Desktop (Download ~500 MB — bitte warten)'
      winget install -e --id Docker.DockerDesktop `
        --accept-package-agreements --accept-source-agreements `
        --override 'install --quiet --accept-license'
      if ($LASTEXITCODE -ne 0 -or -not (Test-Path $desktopExe)) {
        Fehler 'Automatische Installation fehlgeschlagen. Manuell installieren: https://www.docker.com/products/docker-desktop/'
        exit 1
      }
      Ok 'Docker Desktop installiert (Lizenz akzeptiert)'
    }

    # 1c. Installiert, aber Engine läuft nicht → Autostart setzen + jetzt starten
    Aktiviere-DockerAutostart
    if (-not (Starte-DockerDesktop 360)) {
      Fehler 'Docker Desktop wurde gestartet, ist aber nach 6 Minuten noch nicht bereit.'
      Hinweis 'Zeigt das Docker-Desktop-Fenster eine Fehlermeldung? Dann diese beachten.'
      Hinweis 'Sonst warten, bis das Docker-Symbol unten rechts "running" zeigt,'
      Hinweis 'und Kassa-Setup.cmd dann erneut doppelklicken.'
      exit 1
    }
  } else {
    # Docker läuft schon — Autostart trotzdem sicherstellen
    Aktiviere-DockerAutostart
  }
  Ok 'Docker ist erreichbar'
}

# ── 2. Code von GitHub laden (ZIP — bewahrt LF-Zeilenenden für die Container) ─
if (-not (Bestimme-Ref)) { Fehler 'Kein Release auf GitHub gefunden — Internetverbindung prüfen (oder -Version vX.Y.Z angeben).'; exit 1 }
Schritt "Lade Kassa-Code ($($script:Ref)) von GitHub"
$zipUrl  = $script:ZipUrl
$tempDir = Join-Path $env:TEMP ("kassa-install-" + [guid]::NewGuid().ToString('N'))
$zipDatei = Join-Path $tempDir 'kassa.zip'
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
Invoke-WebRequest -Uri $zipUrl -OutFile $zipDatei -UseBasicParsing
Expand-Archive -Path $zipDatei -DestinationPath $tempDir -Force
# GitHub packt in genau einen Ordner (kassa-<Version> bzw. kassa-<Branch>); der Name ist unerheblich
$quellOrdner = Get-ChildItem -LiteralPath $tempDir -Directory | Select-Object -First 1
if (-not $quellOrdner) { Fehler "Entpacktes Verzeichnis nicht gefunden (in $tempDir)"; exit 1 }
$quelle = $quellOrdner.FullName
Ok "Heruntergeladen nach $tempDir"

# ── 3. In das Zielverzeichnis spiegeln (.env und Git-Reste bleiben verschont) ─
Schritt "Installiere nach $Ziel"
New-Item -ItemType Directory -Path $Ziel -Force | Out-Null
# Rechte VOR dem Kopieren setzen: Code und .env erben sie dann von Anfang an (siehe Schuetze-Installationsordner)
Schuetze-Installationsordner $Ziel
# robocopy /MIR spiegelt den neuen Stand; .env wird ausgenommen (bleibt erhalten).
robocopy $quelle $Ziel /MIR /XF .env /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Fehler "Kopieren fehlgeschlagen (robocopy-Code $LASTEXITCODE)"; exit 1 }
$global:LASTEXITCODE = 0
Remove-Item -Recurse -Force $tempDir -ErrorAction SilentlyContinue
Ok 'Code aktualisiert'

# ── 4. .env beim ersten Lauf erzeugen (Secrets generieren) ───────────────────
$envDatei = Join-Path $Ziel '.env'
$erstinstallation = -not (Test-Path $envDatei)
if (Test-Path $envDatei) {
  Schritt 'Bestehende .env gefunden — bleibt unverändert (Update-Modus)'
} else {
  Schritt 'Erzeuge .env mit sicheren Zufalls-Secrets (Erstinstallation)'
  $inhalt = Get-Content -Raw (Join-Path $Ziel '.env.example')
  $inhalt = $inhalt -replace 'POSTGRES_PASSWORD=.*',  ('POSTGRES_PASSWORD=' + (Neues-Secret 24))
  $inhalt = $inhalt -replace 'MASTER_PASSPHRASE=.*',  ('MASTER_PASSPHRASE=' + (Neues-Secret 24))
  $inhalt = $inhalt -replace 'JWT_SECRET=.*',         ('JWT_SECRET='        + (Neues-Secret 48))
  Set-Content -Path $envDatei -Value $inhalt -Encoding utf8
  Ok '.env erstellt'
  Hinweis 'WICHTIG: Sichere dir eine Kopie der .env an einem sicheren Ort!'
  Hinweis 'Die MASTER_PASSPHRASE darf NIE geändert werden oder verloren gehen —'
  Hinweis 'sonst sind die RKSV-Signaturschlüssel unlesbar.'
}

# Ports aus der .env lesen (für Firewall + URL-Tabelle)
function Env-Port([string]$Name, [int]$Standard) {
  $zeile = Select-String -Path $envDatei -Pattern ("^" + $Name + "=(\d+)") -ErrorAction SilentlyContinue
  if ($zeile -and $zeile.Matches[0].Groups[1].Value) { return [int]$zeile.Matches[0].Groups[1].Value }
  return $Standard
}
$ports = [ordered]@{
  'Kassa (Haupt-App)' = (Env-Port 'FRONTEND_PORT' 80)
  'KDS Küche/Schank'  = (Env-Port 'KDS_PORT' 8080)
  'Kundendisplay'     = (Env-Port 'KUNDENDISPLAY_PORT' 8081)
  'Gast-Bestellung'   = (Env-Port 'GAST_PORT' 8082)
  'Kellner-App'       = (Env-Port 'KELLNER_PORT' 8083)
  'SB-Terminal'       = (Env-Port 'TERMINAL_PORT' 8084)
  'Abholmonitor'      = (Env-Port 'ABHOLMONITOR_PORT' 8085)
  'Ticket-App'        = (Env-Port 'TICKETS_PORT' 8086)
  'Einlass-App'       = (Env-Port 'EINLASS_PORT' 8087)
}

# HTTPS im LAN (Profil „lan-https", ops/lan-https.ps1): bei der Erstinstallation einschalten,
# bei Updates nur die fehlende IP nachtragen. Fehler hier brechen die Installation NIE ab.
$lanHttpsAktiv = $false
try {
  $lanHttpsSkript = Join-Path $Ziel 'ops\lan-https.ps1'
  if (Test-Path -LiteralPath $lanHttpsSkript) {
    . $lanHttpsSkript
    $lanHttpsAktiv = [bool](Initialize-LanHttps -EnvDatei $envDatei -Erstinstallation:$erstinstallation)
  }
} catch {
  Hinweis ('HTTPS im LAN übersprungen: ' + $_.Exception.Message)
  $lanHttpsAktiv = $false
}

# ── 4b. Fernwartung (optional): TeamViewer Host installieren + dem Konto zuordnen ─
# Bewusst VOR dem Container-Build: Hakt der Docker-Teil, ist die Box trotzdem aus der
# Ferne erreichbar. Fehler hier brechen die Kassa-Installation NIE ab.
$fwAktiv = $false
try {
  if (-not $OhneFernwartung) {
    $fwKonfigPfad = $null
    # Konfiguration suchen — ohne die Bibliothek zu brauchen (Standardorte)
    if ($FernwartungKonfig) { $fwKonfigPfad = $FernwartungKonfig }
    else {
      foreach ($ordner in @($PSScriptRoot, (Get-Location).Path)) {
        if ($ordner -and (Test-Path -LiteralPath (Join-Path $ordner 'fernwartung.json') -PathType Leaf)) { $fwKonfigPfad = Join-Path $ordner 'fernwartung.json'; break }
      }
    }
    # Mit -OhneDocker (Testlauf) nur auf ausdrücklichen Wunsch — nie versehentlich TeamViewer installieren
    $fwAktiv = [bool](($fwKonfigPfad -or $Fernwartung) -and ((-not $OhneDocker) -or $Fernwartung))
    if ($fwAktiv) {
      $fwLib = Finde-FernwartungBibliothek
      if (-not $fwLib) { throw 'Fernwartungs-Bibliothek (ops\fernwartung.ps1) nicht gefunden und nicht ladbar.' }
      . $fwLib
      if (-not $fwKonfigPfad) { $fwKonfigPfad = Join-Path $(if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }) 'fernwartung.json' }
      [void](Invoke-FernwartungImInstaller -KonfigPfad $fwKonfigPfad -Name $FernwartungName -NeuZuordnen:$FernwartungNeuZuordnen)
    } elseif (-not $OhneDocker) {
      Write-Host ''
      Write-Host '    (Fernwartung: keine fernwartung.json gefunden — übersprungen. Siehe ops/DEPLOYMENT.md)' -ForegroundColor DarkGray
    }
  }
} catch {
  Hinweis ('Fernwartung übersprungen: ' + $_.Exception.Message)
  Hinweis 'Die Kassa wird trotzdem installiert. Fernwartung nachholen: Installer erneut ausführen (ops/DEPLOYMENT.md).'
  $fwAktiv = $false
}

if ($OhneDocker) {
  Schritt 'Testlauf (-OhneDocker): Docker-Build, Firewall und Start übersprungen'
  Ok ("Code + .env liegen bereit in " + $Ziel)
  exit 0
}

# ── 4c. Kartenbrücke (optional): RKSV-Signaturkarte am PC ─────────────────────
# Vor dem Start der Container, damit das Backend Adresse und Schlüssel aus der .env gleich liest.
# Ältere Stände (-Version) haben die Bibliothek nicht — dann gibt es den Schritt nicht.
$kbBibliothek = Join-Path $Ziel 'ops\kartenbruecke\bibliothek.ps1'
if (Test-Path -LiteralPath $kbBibliothek -PathType Leaf) {
  . $kbBibliothek
  [void](Invoke-KartenbrueckeImInstaller -Ziel $Ziel -Neu:$Kartenbruecke -Ohne:$OhneKartenbruecke)
}

# ── 4d. Kein BIOS/keine Treiber über Windows Update, HP-BIOS-Einstellungen prüfen ─
# Fehler brechen die Installation NIE ab. Ältere Stände (-Version) haben das Skript nicht.
$fwSchutz = Join-Path $Ziel 'ops\pc-firmware.ps1'
if (Test-Path -LiteralPath $fwSchutz -PathType Leaf) {
  try { . $fwSchutz; [void](Invoke-FirmwareSchutzImInstaller -Ohne:$OhneFirmwareSchutz) }
  catch { Hinweis ('Firmware-Schutz übersprungen: ' + $_.Exception.Message) }
}

# ── 5. Container bauen + starten ─────────────────────────────────────────────
Schritt 'Baue und starte alle Container (erster Lauf dauert einige Minuten …)'
Push-Location $Ziel
try {
  docker compose up -d --build
  if ($LASTEXITCODE -ne 0) { Fehler 'docker compose up fehlgeschlagen — Ausgabe oben prüfen.'; exit 1 }
} finally { Pop-Location }
Ok 'Container laufen'

# Fernwartungs-Status für die Kassa sichtbar machen (Einstellungen → System → Fernwartung) —
# auch ohne neuen Fernwartungs-Lauf, wenn dieser PC schon eingerichtet ist (der Status folgt der Box,
# z. B. nach „docker compose down -v" oder einer Neuinstallation der Container)
try {
  $fwStatusVorhanden = Test-Path -LiteralPath (Join-Path $env:ProgramData 'KassaPOS\fernwartung-status.json') -PathType Leaf
  if (-not $OhneFernwartung -and ($fwAktiv -or $fwStatusVorhanden)) {
    if (-not $fwAktiv) { $fwLib = Finde-FernwartungBibliothek; if ($fwLib) { . $fwLib } }
    if (Get-Command Veroeffentliche-FernwartungErgebnis -ErrorAction SilentlyContinue) { [void](Veroeffentliche-FernwartungErgebnis -Ziel $Ziel) }
  }
} catch { }

# ── 6. Firewall für Geräte im LAN öffnen ─────────────────────────────────────
Schritt 'Öffne Windows-Firewall für die Kassa-Ports'
$firewallPorts = [ordered]@{}
foreach ($eintrag in $ports.GetEnumerator()) { $firewallPorts[$eintrag.Key] = $eintrag.Value }
if ($lanHttpsAktiv) { foreach ($eintrag in $LanHttpsPorts.GetEnumerator()) { $firewallPorts[$eintrag.Key] = $eintrag.Value } }
foreach ($eintrag in $firewallPorts.GetEnumerator()) {
  $regelName = 'Kassa POS - ' + $eintrag.Key
  $vorhanden = Get-NetFirewallRule -DisplayName $regelName -ErrorAction SilentlyContinue
  if (-not $vorhanden) {
    New-NetFirewallRule -DisplayName $regelName -Direction Inbound -Action Allow `
      -Protocol TCP -LocalPort $eintrag.Value -Profile Any | Out-Null
  }
}
Ok 'Firewall-Regeln vorhanden'

# ── 7. Auf das Backend warten ────────────────────────────────────────────────
Schritt 'Warte auf die Kassa (Gesundheitscheck)'
$frontendPort = $ports['Kassa (Haupt-App)']
$gesund = $false
for ($i = 0; $i -lt 60; $i++) {
  try {
    $res = Invoke-WebRequest -Uri ("http://localhost:" + $frontendPort + "/api/health") -UseBasicParsing -TimeoutSec 3
    if ($res.StatusCode -eq 200) { $gesund = $true; break }
  } catch { }
  Start-Sleep -Seconds 3
}
if ($gesund) { Ok 'Kassa antwortet' } else {
  Hinweis 'Kassa antwortet noch nicht — der erste Start kann dauern.'
  Hinweis ("Status prüfen:  cd " + $Ziel + "  und dann:  docker compose ps   bzw.   docker compose logs backend")
}

# Stammzertifikat der Kassa auf diesem PC vertrauen: sonst zeigt der Browser bei https://<IP>:8443
# „Nicht sicher". Nie ein Abbruchgrund.
if ($lanHttpsAktiv) {
  Schritt 'Zertifikat der Kassa auf diesem PC einrichten'
  try { [void](Install-KassaCaZertifikat) } catch { Hinweis ('Zertifikat nicht eingetragen: ' + $_.Exception.Message) }
}

# ── 8. Geräte-URLs anzeigen ──────────────────────────────────────────────────
$lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
  Select-Object -First 1 -ExpandProperty IPAddress)
if (-not $lanIp) { $lanIp = '<IP-dieses-PCs>' }

Write-Host ''
Write-Host '=============================================' -ForegroundColor Green
Write-Host ' Kassa POS ist installiert!' -ForegroundColor Green
Write-Host '=============================================' -ForegroundColor Green
Write-Host ''
Write-Host ' Geräte-URLs (im selben Netzwerk):' -ForegroundColor Cyan
foreach ($eintrag in $ports.GetEnumerator()) {
  $port = $eintrag.Value
  $suffix = ''
  if ($port -ne 80) { $suffix = ':' + $port }
  Write-Host ('   {0,-18} http://{1}{2}' -f ($eintrag.Key + ':'), $lanIp, $suffix)
}
if ($lanHttpsAktiv) { Show-LanHttpsAdressen -EnvDatei $envDatei }
Write-Host ''
Write-Host ' Erste Schritte:' -ForegroundColor Cyan
Write-Host ('   1. Am PC öffnen:  http://localhost' + $(if ($ports['Kassa (Haupt-App)'] -ne 80) { ':' + $ports['Kassa (Haupt-App)'] } else { '' }))
Write-Host '   2. Setup-Assistent ausfüllen (Firma, Kasse, Admin) — RKSV-Testmodus wählen'
Write-Host '   3. Bondrucker: Einstellungen -> Hardware -> IP des LAN-Druckers eintragen + Testdruck'
Write-Host ''
Write-Host ' Update später: Kassa-Setup.cmd einfach erneut doppelklicken.' -ForegroundColor Yellow
Write-Host ' Autostart ist eingerichtet: Nach einem PC-Neustart starten Docker Desktop' -ForegroundColor Yellow
Write-Host ' und alle Kassa-Container automatisch (Anmeldung am PC genügt).' -ForegroundColor Yellow
Write-Host ''
