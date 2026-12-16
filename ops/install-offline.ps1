# =============================================================================
# Kassa POS — Offline-Installer (Windows, OHNE Internet)
#
# Liegt im Offline-Paket (erstellt mit erstelle-offline-paket.ps1) und
# installiert die komplette Kassa vom USB-Stick:
#   1. WSL2 + Docker Desktop aus dem Paket (falls nötig; inkl. Autostart)
#   2. Code aus code.zip nach C:\kassa-pos
#   3. .env mit sicheren Zufalls-Secrets (nur beim ersten Lauf)
#   4. docker load kassa-images.tar  ->  docker compose up (ohne Build)
#   5. Windows-Firewall + Geräte-URL-Tabelle
#   (optional) Fernwartung: TeamViewer Host aus dem Paket installieren + dem eigenen
#   TeamViewer-Konto zuordnen — nur mit fernwartung.json im Paketordner
#   Schutz vor ungeplanten BIOS-/Treiber-Updates, HP-BIOS-Prüfung (ops/pc-firmware.ps1)
#
# Start über Kassa-Setup-Offline.cmd (Doppelklick) im selben Ordner.
# Erneut ausführen = Update (Daten/.env bleiben erhalten).
# Kompatibel mit Windows PowerShell 5.1.
# =============================================================================

param(
  [string]$Ziel = 'C:\kassa-pos',
  # Nur Code + .env vorbereiten, Docker/Firewall überspringen (Testlauf)
  [switch]$OhneDocker,

  # ── Fernwartung (TeamViewer Host) — optional, siehe ops/DEPLOYMENT.md ──────
  # Läuft, sobald eine fernwartung.json neben diesem Skript (im Paketordner) liegt
  # oder -Fernwartung gesetzt ist. Den TeamViewer-Installer legt erstelle-offline-paket.ps1
  # ins Paket; die fernwartung.json (enthält das Token) legt man selbst dazu.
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
$ProgressPreference    = 'SilentlyContinue'

# Paket-Ordner = Ordner dieses Skripts (USB-Stick)
$paket = $PSScriptRoot
if (-not $paket) { $paket = Split-Path -Parent $MyInvocation.MyCommand.Path }

function Schritt([string]$Text)  { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Ok([string]$Text)       { Write-Host "    OK: $Text" -ForegroundColor Green }
function Hinweis([string]$Text)  { Write-Host "    $Text" -ForegroundColor Yellow }
function Fehler([string]$Text)   { Write-Host "FEHLER: $Text" -ForegroundColor Red }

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

# Fernwartungs-Bibliothek (fernwartung.ps1) liegt im Paketordner neben diesem Skript
# (und nach Schritt 2 auch im installierten Code). Kein Download — dies ist die Offline-Variante.
function Finde-FernwartungBibliothek {
  foreach ($k in @((Join-Path $paket 'fernwartung.ps1'), (Join-Path $Ziel 'ops\fernwartung.ps1'))) {
    if (Test-Path -LiteralPath $k -PathType Leaf) { return $k }
  }
  return $null
}

Write-Host ''
Write-Host '=====================================================' -ForegroundColor Cyan
Write-Host ' Kassa POS — Offline-Installation / Update (Windows)' -ForegroundColor Cyan
Write-Host '=====================================================' -ForegroundColor Cyan

# ── Trockenlauf: NUR die geplanten Fernwartungs-Schritte zeigen, nichts verändern ─
if ($Trockenlauf) {
  Hinweis 'Trockenlauf: Es wird nichts installiert oder verändert — die Kassa-Installation selbst'
  Hinweis 'wird nicht simuliert, angezeigt werden nur die Schritte der Fernwartung.'
  $fwLib = Finde-FernwartungBibliothek
  if (-not $fwLib) { Fehler 'fernwartung.ps1 fehlt im Paketordner (neues Offline-Paket erstellen).'; exit 1 }
  . $fwLib
  $fwKonfigPfad = Finde-FernwartungKonfig -Pfad $FernwartungKonfig -InstallerOrdner $paket
  if (-not $fwKonfigPfad) { Fehler 'Keine fernwartung.json gefunden (in den Paketordner legen oder -FernwartungKonfig <Pfad> angeben).'; exit 1 }
  $fwErgebnis = Invoke-FernwartungImInstaller -KonfigPfad $fwKonfigPfad -Name $FernwartungName -NeuZuordnen:$FernwartungNeuZuordnen -Trockenlauf
  if ($fwErgebnis.Erfolg) { exit 0 } else { exit 1 }
}

# ── 0. Administrator + Paket-Inhalt prüfen ───────────────────────────────────
$istAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
            ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $istAdmin -and -not $OhneDocker) {
  Fehler 'Bitte über Kassa-Setup-Offline.cmd starten (holt Administrator-Rechte).'
  exit 1
}
foreach ($datei in @('code.zip')) {
  if (-not (Test-Path (Join-Path $paket $datei))) {
    Fehler "Paket unvollständig: $datei fehlt neben diesem Skript."
    exit 1
  }
}

$desktopExe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'

function Docker-Laeuft {
  try { docker info *> $null; return ($LASTEXITCODE -eq 0) } catch { return $false }
}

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

# ── 1. Docker Desktop (offline) ──────────────────────────────────────────────
if (-not $OhneDocker) {
  Schritt 'Prüfe Docker Desktop'

  if (-not (Docker-Laeuft)) {

    if (-not (Test-Path $desktopExe)) {
      # 1a. WSL2-Windows-Funktionen (offline aktivierbar; ggf. einmaliger Neustart)
      Schritt 'Prüfe Windows-Funktion WSL2'
      $neustartNoetig = $false
      foreach ($feature in @('Microsoft-Windows-Subsystem-Linux', 'VirtualMachinePlatform')) {
        $f = Get-WindowsOptionalFeature -Online -FeatureName $feature
        if ($f.State -ne 'Enabled') {
          Hinweis "Aktiviere $feature …"
          $erg = Enable-WindowsOptionalFeature -Online -FeatureName $feature -All -NoRestart
          if ($erg.RestartNeeded) { $neustartNoetig = $true }
        }
      }
      # WSL2-Kernel aus dem Paket (still installierbar, kein Internet nötig)
      $kernelMsi = Join-Path $paket 'wsl_update_x64.msi'
      if (Test-Path $kernelMsi) {
        Hinweis 'Installiere WSL2-Kernel-Update …'
        Start-Process msiexec.exe -ArgumentList '/i', ('"' + $kernelMsi + '"'), '/qn' -Wait
      }
      if ($neustartNoetig) {
        Write-Host ''
        Hinweis '>>> NEUSTART ERFORDERLICH (einmalig, wegen Windows-Funktion WSL2). <<<'
        Hinweis 'Nach dem Neustart Kassa-Setup-Offline.cmd ERNEUT doppelklicken —'
        Hinweis 'die Installation läuft dann automatisch weiter.'
        exit 0
      }

      # 1b. Docker Desktop aus dem Paket installieren (Lizenz wird akzeptiert)
      $dockerInstaller = Join-Path $paket 'DockerDesktopInstaller.exe'
      if (-not (Test-Path $dockerInstaller)) {
        Fehler 'DockerDesktopInstaller.exe fehlt im Paket.'
        exit 1
      }
      Schritt 'Installiere Docker Desktop aus dem Paket (dauert einige Minuten)'
      Start-Process $dockerInstaller -ArgumentList 'install', '--quiet', '--accept-license' -Wait
      if (-not (Test-Path $desktopExe)) {
        Fehler 'Docker-Desktop-Installation fehlgeschlagen.'
        exit 1
      }
      Ok 'Docker Desktop installiert (Lizenz akzeptiert)'
    }

    Aktiviere-DockerAutostart
    if (-not (Starte-DockerDesktop 360)) {
      Fehler 'Docker Desktop wurde gestartet, ist aber nach 6 Minuten noch nicht bereit.'
      Hinweis 'Bitte warten, bis das Docker-Symbol unten rechts "running" zeigt,'
      Hinweis 'und Kassa-Setup-Offline.cmd dann erneut doppelklicken.'
      exit 1
    }
  } else {
    Aktiviere-DockerAutostart
  }
  Ok 'Docker ist erreichbar'
}

# ── 2. Code aus dem Paket installieren ───────────────────────────────────────
Schritt "Installiere Code nach $Ziel"
$tempDir = Join-Path $env:TEMP ("kassa-offline-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
Expand-Archive -Path (Join-Path $paket 'code.zip') -DestinationPath $tempDir -Force
$quelle = Get-ChildItem -Path $tempDir -Directory | Where-Object { $_.Name -like 'kassa-*' } | Select-Object -First 1
if (-not $quelle) { Fehler 'code.zip hat unerwarteten Inhalt.'; exit 1 }
New-Item -ItemType Directory -Path $Ziel -Force | Out-Null
# Rechte VOR dem Kopieren setzen: Code und .env erben sie dann von Anfang an (siehe Schuetze-Installationsordner)
Schuetze-Installationsordner $Ziel
robocopy $quelle.FullName $Ziel /MIR /XF .env /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Fehler "Kopieren fehlgeschlagen (robocopy-Code $LASTEXITCODE)"; exit 1 }
$global:LASTEXITCODE = 0
Remove-Item -Recurse -Force $tempDir -ErrorAction SilentlyContinue
Ok 'Code installiert'

# ── 3. .env beim ersten Lauf erzeugen ────────────────────────────────────────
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
}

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

# ── 3b. Fernwartung (optional): TeamViewer Host installieren + dem Konto zuordnen ─
# Der Installer liegt im Paketordner (erstelle-offline-paket.ps1 legt ihn dorthin).
# Ohne Internet merkt TeamViewer die Zuordnung vor und führt sie aus, sobald die Kasse
# online ist. Fehler hier brechen die Kassa-Installation NIE ab.
$fwAktiv = $false
try {
  if (-not $OhneFernwartung) {
    $fwKonfigPfad = $null
    if ($FernwartungKonfig) { $fwKonfigPfad = $FernwartungKonfig }
    else {
      foreach ($ordner in @($paket, (Get-Location).Path)) {
        if ($ordner -and (Test-Path -LiteralPath (Join-Path $ordner 'fernwartung.json') -PathType Leaf)) { $fwKonfigPfad = Join-Path $ordner 'fernwartung.json'; break }
      }
    }
    # Mit -OhneDocker (Testlauf) nur auf ausdrücklichen Wunsch — nie versehentlich TeamViewer installieren
    $fwAktiv = [bool](($fwKonfigPfad -or $Fernwartung) -and ((-not $OhneDocker) -or $Fernwartung))
    if ($fwAktiv) {
      $fwLib = Finde-FernwartungBibliothek
      if (-not $fwLib) { throw 'fernwartung.ps1 fehlt im Paketordner (neues Offline-Paket erstellen).' }
      . $fwLib
      if (-not $fwKonfigPfad) { $fwKonfigPfad = Join-Path $paket 'fernwartung.json' }
      [void](Invoke-FernwartungImInstaller -KonfigPfad $fwKonfigPfad -Name $FernwartungName -NeuZuordnen:$FernwartungNeuZuordnen)
    } elseif (-not $OhneDocker) {
      Write-Host ''
      Write-Host '    (Fernwartung: keine fernwartung.json im Paketordner — übersprungen. Siehe ops/DEPLOYMENT.md)' -ForegroundColor DarkGray
    }
  }
} catch {
  Hinweis ('Fernwartung übersprungen: ' + $_.Exception.Message)
  Hinweis 'Die Kassa wird trotzdem installiert. Fernwartung nachholen: Setup erneut ausführen (ops/DEPLOYMENT.md).'
  $fwAktiv = $false
}

if ($OhneDocker) {
  Schritt 'Testlauf (-OhneDocker): Image-Import, Start und Firewall übersprungen'
  Ok ("Code + .env liegen bereit in " + $Ziel)
  exit 0
}

# ── 3c. Kartenbrücke (optional): RKSV-Signaturkarte am PC ─────────────────────
# Vor dem Start der Container, damit das Backend Adresse und Schlüssel aus der .env gleich liest.
# Ältere Stände (-Version) haben die Bibliothek nicht — dann gibt es den Schritt nicht.
$kbBibliothek = Join-Path $Ziel 'ops\kartenbruecke\bibliothek.ps1'
if (Test-Path -LiteralPath $kbBibliothek -PathType Leaf) {
  . $kbBibliothek
  [void](Invoke-KartenbrueckeImInstaller -Ziel $Ziel -Neu:$Kartenbruecke -Ohne:$OhneKartenbruecke)
}

# ── 3d. Kein BIOS/keine Treiber über Windows Update, HP-BIOS-Einstellungen prüfen ─
# Braucht kein Internet. Fehler brechen die Installation NIE ab.
$fwSchutz = Join-Path $Ziel 'ops\pc-firmware.ps1'
if (Test-Path -LiteralPath $fwSchutz -PathType Leaf) {
  try { . $fwSchutz; [void](Invoke-FirmwareSchutzImInstaller -Ohne:$OhneFirmwareSchutz) }
  catch { Hinweis ('Firmware-Schutz übersprungen: ' + $_.Exception.Message) }
}

# ── 4. Images importieren + Container starten (KEIN Internet nötig) ──────────
$imagesTar = Join-Path $paket 'kassa-images.tar'
if (-not (Test-Path $imagesTar)) { Fehler 'kassa-images.tar fehlt im Paket.'; exit 1 }
Schritt 'Importiere Docker-Images aus dem Paket (dauert einige Minuten)'
docker load -i $imagesTar
if ($LASTEXITCODE -ne 0) { Fehler 'docker load fehlgeschlagen.'; exit 1 }
Ok 'Images importiert'

Schritt 'Starte alle Container'
Push-Location $Ziel
try {
  docker compose up -d --no-build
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

# ── 5. Firewall öffnen ───────────────────────────────────────────────────────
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

# ── 6. Gesundheitscheck + URLs ───────────────────────────────────────────────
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

$lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
  Select-Object -First 1 -ExpandProperty IPAddress)
if (-not $lanIp) { $lanIp = '<IP-dieses-PCs>' }

Write-Host ''
Write-Host '=============================================' -ForegroundColor Green
Write-Host ' Kassa POS ist installiert (offline)!' -ForegroundColor Green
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
Write-Host ' Update: neues Offline-Paket erstellen und hier erneut doppelklicken.' -ForegroundColor Yellow
Write-Host ' Autostart ist eingerichtet: Docker + Kassa starten mit Windows.' -ForegroundColor Yellow
Write-Host ''
