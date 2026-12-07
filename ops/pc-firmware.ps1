# =============================================================================
# Kassa — Schutz vor ungeplanten BIOS- und Treiber-Updates (Windows-Kassen-PCs)
#
# Hintergrund (Dezember 2026): Zwei HP-Kassen-PCs (EliteDesk 800 G5, BIOS R21) hatten
# kurz nacheinander kein bzw. ein dreifaches Bild schon ab dem HP-Logo. Windows Update
# hatte das BIOS selbst eingespielt („HP Inc. Firmware Driver Update"), danach standen
# BIOS-Einstellungen anders (einmal war Legacy wieder aktiv). Eine Kassa soll ihr BIOS
# und ihre Treiber nur bekommen, wenn jemand das bewusst tut.
#
# Was der Schritt tut (bei jeder Installation und jedem Update über den Installer):
#   1. Windows Update spielt keine Treiber und keine Firmware mehr ein
#      (Richtlinie „Treiber nicht in Windows-Updates einschließen",
#      ExcludeWUDriversInQualityUpdate = 1). Sicherheitsupdates kommen weiter.
#   2. Nur HP-PCs (HP-BIOS-WMI root\HP\InstrumentedBIOS):
#      - „Native OS Firmware Update Service" → Disable (BIOS-Updates aus Windows)
#      - „Automatic BIOS Update Setting"     → Disable (BIOS holt sich selbst Updates)
#      - Legacy/CSM aktiv, Windows startet aber per UEFI → Legacy aus
#        („Legacy Support Disable and Secure Boot Disable", „Legacy Boot Options" Disable).
#        Secure Boot bleibt dabei so, wie es war (aus), damit BitLocker nicht nach dem
#        Wiederherstellungsschlüssel fragt.
#      - Alle BIOS-Einstellungen werden unter %ProgramData%\KassaPOS\bios gesichert
#        (erster-stand.txt bleibt für immer, letzter-stand.txt wird fortgeschrieben,
#        jede Änderung zusätzlich als stand-<Zeitpunkt>.txt). Hat sich seit dem letzten
#        Lauf etwas verstellt, zeigt der Schritt die Unterschiede an.
#
# Fehler brechen die Kassa-Installation NIE ab. Kein BIOS-Passwort nötig; ist eines
# gesetzt, meldet der Schritt das nur (Einstellung dann im F10-Menü ändern).
#
# Allein aufrufen (PowerShell ALS ADMINISTRATOR, im Kassa-Ordner):
#   powershell -NoProfile -ExecutionPolicy Bypass -File ops\pc-firmware.ps1             # prüfen + schützen
#   powershell -NoProfile -ExecutionPolicy Bypass -File ops\pc-firmware.ps1 -NurPruefen # nur anzeigen
#
# Als Bibliothek: . ops\pc-firmware.ps1 lädt nur Funktionen (Installer, Tests).
# Tests: ops/test-pc-firmware.ps1 — Windows PowerShell 5.1 und pwsh.
#
# Achtung: PowerShell zählt auch typografische Anführungszeichen als Anführungszeichen. In doppelt
# quotierten Texten darum keine verwenden.
# =============================================================================

param(
  # Nur anzeigen, nichts ändern (nur beim eigenständigen Aufruf)
  [switch]$NurPruefen
)

# Ausgabe: im Installer gibt es Schritt/Ok/Hinweis/Fehler schon — allein aufgerufen fehlen sie
if (-not (Get-Command Schritt -ErrorAction SilentlyContinue)) { function Schritt([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan } }
if (-not (Get-Command Ok      -ErrorAction SilentlyContinue)) { function Ok([string]$Text)      { Write-Host "    OK: $Text" -ForegroundColor Green } }
if (-not (Get-Command Hinweis -ErrorAction SilentlyContinue)) { function Hinweis([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow } }
if (-not (Get-Command Fehler  -ErrorAction SilentlyContinue)) { function Fehler([string]$Text)  { Write-Host "FEHLER: $Text" -ForegroundColor Red } }

$FW_WU_SCHLUESSEL = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate'
$FW_WU_WERT       = 'ExcludeWUDriversInQualityUpdate'

# Einstellungen, die sich von selbst ändern — kein Grund für einen Hinweis: Zähler, Zeitstempel und die
# Boot-Geräte-Liste (HP_Disk0Map…: hängt davon ab, welche Laufwerke, USB-Sticks und Netzwerke gerade da sind)
$FW_FLUECHTIG = 'Counter$|Time Stamp$|Last Execution Status$|^HP_Disk0Map'

# ── Systemzugriffe (in den Tests ersetzt) ─────────────────────────────────────

function Get-FwHersteller {
  try { return [string](Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop).Manufacturer } catch { return '' }
}

# 'UEFI' oder 'Legacy' — so, wie Windows gestartet wurde
function Get-FwStartart { return [string]$env:firmware_type }

function Get-FwSicherungsOrdner { return (Join-Path $env:ProgramData 'KassaPOS\bios') }

function Get-FwJetzt { return (Get-Date) }

# Alle HP-BIOS-Einstellungen als Name → Wert (Wert wie vom BIOS, z. B. 'Disable,*Enable').
# Wirft, wenn die Schnittstelle fehlt oder der Zugriff verweigert wird.
function Get-HpBiosEinstellungen {
  $liste = Get-CimInstance -Namespace 'root\HP\InstrumentedBIOS' -ClassName HP_BIOSSetting -ErrorAction Stop
  $ergebnis = [ordered]@{}
  foreach ($e in @($liste | Sort-Object Name)) {
    if ($e.Name -and -not $ergebnis.Contains([string]$e.Name)) { $ergebnis[[string]$e.Name] = [string]$e.Value }
  }
  return $ergebnis
}

# Setzt eine HP-BIOS-Einstellung (wirkt beim nächsten Start). Rückgabe: HP-Code, 0 = ok
function Set-HpBiosEinstellung([string]$Name, [string]$Wert) {
  $schnittstelle = Get-CimInstance -Namespace 'root\HP\InstrumentedBIOS' -ClassName HP_BIOSSettingInterface -ErrorAction Stop
  $r = Invoke-CimMethod -InputObject $schnittstelle -MethodName SetBIOSSetting -Arguments @{ Name = $Name; Value = $Wert; Password = '' } -ErrorAction Stop
  if ($null -ne $r.Return) { return [int]$r.Return }
  return [int]$r.ReturnValue
}

function Get-WuTreiberSperre {
  try { return [int](Get-ItemProperty -Path $FW_WU_SCHLUESSEL -Name $FW_WU_WERT -ErrorAction Stop).$FW_WU_WERT } catch { return $null }
}

function Set-WuTreiberSperre {
  # Nicht New-Item -Force: das würde einen bestehenden Schlüssel samt Werten neu anlegen
  if (-not (Test-Path -LiteralPath $FW_WU_SCHLUESSEL)) { New-Item -Path $FW_WU_SCHLUESSEL | Out-Null }
  New-ItemProperty -Path $FW_WU_SCHLUESSEL -Name $FW_WU_WERT -Value 1 -PropertyType DWord -Force | Out-Null
}

# ── Reine Logik ───────────────────────────────────────────────────────────────

function Test-FwIstHp([string]$Hersteller) { return ($Hersteller -match '^\s*(HP|Hewlett)') }

# Aktuelle Auswahl einer HP-Aufzählung ('Disable,*Enable' → 'Enable'); andere Werte unverändert
function Get-HpAktuellerWert([string]$Wert) {
  if ($null -eq $Wert) { return $null }
  foreach ($teil in ($Wert -split ',')) { if ($teil.StartsWith('*')) { return $teil.Substring(1) } }
  return $Wert
}

# Bietet die Aufzählung diese Auswahl an?
function Test-HpHatOption([string]$Wert, [string]$Option) {
  if ($null -eq $Wert) { return $false }
  foreach ($teil in ($Wert -split ',')) { if ($teil.TrimStart('*') -eq $Option) { return $true } }
  return $false
}

function Text-HpCode([int]$Code) {
  switch ($Code) {
    0 { return 'ok' }
    1 { return 'nicht unterstützt' }
    2 { return 'unbekannter Fehler' }
    3 { return 'Zeitüberschreitung' }
    4 { return 'fehlgeschlagen' }
    5 { return 'ungültiger Wert' }
    6 { return 'BIOS-Passwort gesetzt — Einstellung im F10-Menü ändern' }
    default { return "Code $Code" }
  }
}

# Welche HP-Einstellungen sind zu ändern? Liste von @{ Name; Wert; Grund }
function Get-HpBiosPlan($Einstellungen, [string]$Startart) {
  $plan = New-Object System.Collections.Generic.List[object]
  $name = 'Native OS Firmware Update Service'
  if ($Einstellungen.Contains($name) -and (Get-HpAktuellerWert $Einstellungen[$name]) -eq 'Enable' -and (Test-HpHatOption $Einstellungen[$name] 'Disable')) {
    $plan.Add(@{ Name = $name; Wert = 'Disable'; Grund = 'Windows Update spielt sonst BIOS-Updates ein' })
  }
  $name = 'Automatic BIOS Update Setting'
  if ($Einstellungen.Contains($name) -and (Get-HpAktuellerWert $Einstellungen[$name]) -ne 'Disable' -and (Test-HpHatOption $Einstellungen[$name] 'Disable')) {
    $plan.Add(@{ Name = $name; Wert = 'Disable'; Grund = 'das BIOS holt sich sonst selbst Updates' })
  }
  # Legacy/CSM nur abschalten, wenn Windows nachweislich per UEFI startet — sonst startet es nicht mehr
  $name = 'Configure Legacy Support and Secure Boot'
  $ziel = 'Legacy Support Disable and Secure Boot Disable'
  if ($Startart -eq 'UEFI' -and $Einstellungen.Contains($name) -and (Get-HpAktuellerWert $Einstellungen[$name]) -like 'Legacy Support Enable*' -and (Test-HpHatOption $Einstellungen[$name] $ziel)) {
    $plan.Add(@{ Name = $name; Wert = $ziel; Grund = 'Legacy/CSM stört die Bildausgabe, Windows startet per UEFI' })
    $name = 'Legacy Boot Options'
    if ($Einstellungen.Contains($name) -and (Get-HpAktuellerWert $Einstellungen[$name]) -eq 'Enable' -and (Test-HpHatOption $Einstellungen[$name] 'Disable')) {
      $plan.Add(@{ Name = $name; Wert = 'Disable'; Grund = 'gehört zu Legacy/CSM' })
    }
  }
  return ,$plan
}

# Legacy aktiv, aber Windows startet NICHT per UEFI → nur melden
function Test-HpLegacyNurMelden($Einstellungen, [string]$Startart) {
  $name = 'Configure Legacy Support and Secure Boot'
  return ($Startart -ne 'UEFI' -and $Einstellungen.Contains($name) -and (Get-HpAktuellerWert $Einstellungen[$name]) -like 'Legacy Support Enable*')
}

# Manche Werte gehen über mehrere Zeilen (z. B. HP_Disk0MapForUefiBootOrder): in der Datei als \n, damit jede
# Einstellung genau eine Zeile bleibt und der Vergleich Datei gegen BIOS dieselbe Schreibweise sieht
function Normalize-BiosWert([string]$Wert) {
  if ($null -eq $Wert) { return '' }
  return (($Wert -replace "`r?`n", '\n').TrimEnd())
}

# Stand als Text: eine Zeile je Einstellung „Name = Wert"
function Format-BiosStand($Einstellungen) {
  $zeilen = foreach ($k in $Einstellungen.Keys) { "$k = $(Normalize-BiosWert $Einstellungen[$k])" }
  return (@($zeilen) -join "`r`n")
}

function Read-BiosStand([string]$Text) {
  $ergebnis = [ordered]@{}
  foreach ($zeile in ($Text -split "`r?`n")) {
    $i = $zeile.IndexOf(' = ')
    if ($i -gt 0) { $ergebnis[$zeile.Substring(0, $i)] = $zeile.Substring($i + 3) }
  }
  return $ergebnis
}

# Unterschiede zweier Stände (ohne Zähler/Zeitstempel). Liste von Texten
function Compare-BiosStand($Alt, $Neu) {
  $diff = New-Object System.Collections.Generic.List[string]
  foreach ($k in $Neu.Keys) {
    if ($k -match $FW_FLUECHTIG) { continue }
    if (-not $Alt.Contains($k)) { $diff.Add("$k`: neu = $(Get-HpAktuellerWert $Neu[$k])"); continue }
    if ((Normalize-BiosWert $Alt[$k]) -ne (Normalize-BiosWert $Neu[$k])) { $diff.Add("$k`: $(Get-HpAktuellerWert $Alt[$k]) -> $(Get-HpAktuellerWert $Neu[$k])") }
  }
  foreach ($k in $Alt.Keys) {
    if ($k -match $FW_FLUECHTIG) { continue }
    if (-not $Neu.Contains($k)) { $diff.Add("$k`: entfernt") }
  }
  return ,$diff
}

function Write-FwDatei([string]$Pfad, [string]$Text) {
  [System.IO.File]::WriteAllText($Pfad, $Text + "`r`n", (New-Object System.Text.UTF8Encoding($true)))
}

# ── Ablauf ────────────────────────────────────────────────────────────────────

# Prüft und schützt; wirft nie. Ergebnis (für Installer und Tests):
#   WuSperre:     'gesetzt' | 'war gesetzt' | 'fehlt' (NurPruefen) | 'fehler'
#   Hp:           'kein HP' | 'nicht lesbar' | 'geprüft'
#   Aenderungen:  gesetzte HP-Einstellungen ('Name = Wert')
#   Fehlschlaege: HP-Einstellungen, die das BIOS abgelehnt hat
#   Abweichungen: Unterschiede zum letzten gesicherten Stand
#   NeustartNoetig
function Invoke-FirmwareSchutz {
  param([switch]$NurPruefen)
  $ergebnis = [ordered]@{
    WuSperre = 'fehler'; Hp = 'kein HP'; Aenderungen = @(); Fehlschlaege = @(); Abweichungen = @(); NeustartNoetig = $false
  }

  # 1. Windows Update: keine Treiber und keine Firmware
  try {
    if ((Get-WuTreiberSperre) -eq 1) {
      $ergebnis.WuSperre = 'war gesetzt'
      Ok 'Windows Update spielt keine Treiber/Firmware ein (war schon so)'
    } elseif ($NurPruefen) {
      $ergebnis.WuSperre = 'fehlt'
      Hinweis 'Windows Update darf Treiber und Firmware (auch das BIOS) einspielen.'
    } else {
      Set-WuTreiberSperre
      $ergebnis.WuSperre = 'gesetzt'
      Ok 'Windows Update spielt ab jetzt keine Treiber/Firmware mehr ein (Sicherheitsupdates kommen weiter)'
    }
  } catch {
    Hinweis ('Windows-Update-Richtlinie nicht gesetzt: ' + $_.Exception.Message)
  }

  # 2. HP-BIOS
  if (-not (Test-FwIstHp (Get-FwHersteller))) { return $ergebnis }
  try { $einst = Get-HpBiosEinstellungen } catch {
    $ergebnis.Hp = 'nicht lesbar'
    Hinweis ('HP-BIOS-Einstellungen nicht lesbar: ' + $_.Exception.Message)
    return $ergebnis
  }
  $ergebnis.Hp = 'geprüft'
  $version = Get-HpAktuellerWert $einst['System BIOS Version']
  if ($version) { Ok "BIOS: $version" }

  # 2a. Unterschiede zum letzten Lauf (z. B. ein BIOS-Update dazwischen)
  $ordner = Get-FwSicherungsOrdner
  $letzter = Join-Path $ordner 'letzter-stand.txt'
  $standText = Format-BiosStand $einst
  try {
    if (Test-Path -LiteralPath $letzter -PathType Leaf) {
      $alt = Read-BiosStand ([System.IO.File]::ReadAllText($letzter, [System.Text.Encoding]::UTF8))
      $diff = Compare-BiosStand $alt $einst; $ergebnis.Abweichungen = @($diff)
      if ($ergebnis.Abweichungen.Count -gt 0) {
        Hinweis 'BIOS-Einstellungen haben sich seit dem letzten Lauf geändert:'
        foreach ($d in $ergebnis.Abweichungen) { Hinweis "  - $d" }
      }
    }
  } catch { Hinweis ('Letzter BIOS-Stand nicht lesbar: ' + $_.Exception.Message) }

  # 2b. Einstellungen ändern
  $plan = Get-HpBiosPlan $einst (Get-FwStartart)
  if (Test-HpLegacyNurMelden $einst (Get-FwStartart)) {
    Hinweis 'Legacy/CSM ist aktiv und Windows startet nicht per UEFI — bleibt unverändert (sonst startet Windows nicht mehr).'
  }
  foreach ($p in $plan) {
    if ($NurPruefen) { Hinweis "Würde setzen: $($p.Name) = $($p.Wert) ($($p.Grund))"; continue }
    try { $code = Set-HpBiosEinstellung $p.Name $p.Wert } catch { $code = -1; $grund = $_.Exception.Message }
    if ($code -eq 0) {
      $ergebnis.Aenderungen += "$($p.Name) = $($p.Wert)"
      $ergebnis.NeustartNoetig = $true
      Ok "BIOS: $($p.Name) = $($p.Wert) ($($p.Grund))"
    } else {
      $text = $(if ($code -eq -1) { $grund } else { Text-HpCode $code })
      $ergebnis.Fehlschlaege += "$($p.Name): $text"
      Hinweis "BIOS: $($p.Name) nicht geändert — $text"
    }
  }
  if ($plan.Count -eq 0) { Ok 'BIOS-Einstellungen passen' }
  if ($ergebnis.NeustartNoetig) {
    Hinweis 'Die BIOS-Änderungen wirken nach dem nächsten Neustart (bei Legacy/CSM unter Umständen erst nach dem zweiten).'
  }

  # 2c. Stand sichern — nach den eigenen Änderungen, damit der nächste Lauf sie nicht als Abweichung meldet
  if (-not $NurPruefen) {
    try {
      if ($ergebnis.Aenderungen.Count -gt 0) {
        try { $einst = Get-HpBiosEinstellungen; $standText = Format-BiosStand $einst } catch { }
      }
      if (-not (Test-Path -LiteralPath $ordner)) { New-Item -ItemType Directory -Path $ordner | Out-Null }
      $erster = Join-Path $ordner 'erster-stand.txt'
      if (-not (Test-Path -LiteralPath $erster)) { Write-FwDatei $erster $standText }
      $bisher = $null
      if (Test-Path -LiteralPath $letzter) { $bisher = ([System.IO.File]::ReadAllText($letzter, [System.Text.Encoding]::UTF8)).TrimEnd("`r", "`n") }
      if ($bisher -ne $standText) {
        Write-FwDatei $letzter $standText
        Write-FwDatei (Join-Path $ordner ('stand-' + (Get-FwJetzt).ToString('yyyyMMdd-HHmmss') + '.txt')) $standText
      }
      Ok "BIOS-Stand gesichert: $ordner"
    } catch { Hinweis ('BIOS-Stand nicht gesichert: ' + $_.Exception.Message) }
  }
  return $ergebnis
}

# Schritt der Kassa-Installer. Fehler brechen die Installation NIE ab.
function Invoke-FirmwareSchutzImInstaller {
  param([switch]$Ohne)
  if ($Ohne) { return $null }
  try {
    Schritt 'Schütze vor ungeplanten BIOS- und Treiber-Updates'
    return (Invoke-FirmwareSchutz)
  } catch {
    Hinweis ('Firmware-Schutz übersprungen: ' + $_.Exception.Message)
    Hinweis 'Die Kassa wird trotzdem installiert. Nachholen: ops\pc-firmware.ps1 (ops/DEPLOYMENT.md, Abschnitt 9c).'
    return $null
  }
}

# ── Eigenständiger Aufruf ─────────────────────────────────────────────────────
if ($MyInvocation.InvocationName -ne '.') {
  $istAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
              ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $istAdmin) {
    Fehler 'Bitte PowerShell ALS ADMINISTRATOR starten (Rechtsklick -> "Als Administrator ausführen").'
    exit 1
  }
  if ($NurPruefen) { Schritt 'Prüfe BIOS- und Treiber-Updates (nur anzeigen, nichts ändern)' }
  else { Schritt 'Schütze vor ungeplanten BIOS- und Treiber-Updates' }
  [void](Invoke-FirmwareSchutz -NurPruefen:$NurPruefen)
  exit 0
}
