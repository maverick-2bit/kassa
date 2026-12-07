# =============================================================================
# Kassa POS — Tests für den Firmware-Schutz (ops/pc-firmware.ps1)
#
# Prüft OHNE etwas am PC zu ändern: Registry, HP-BIOS-WMI, Hersteller und Startart
# werden durch Funktionen ersetzt, die nur Aufrufe mitschreiben. Die Sicherungsdateien
# landen in einem Temp-Ordner.
#
# Aufruf:   powershell -NoProfile -ExecutionPolicy Bypass -File ops\test-pc-firmware.ps1
#           pwsh -NoProfile -File ops/test-pc-firmware.ps1
# Exit-Code 0 = alles bestanden, 1 = mindestens ein Test fehlgeschlagen.
# =============================================================================

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }

. (Join-Path $here 'pc-firmware.ps1')

# ---- Mini-Testrahmen --------------------------------------------------------
$script:Anzahl = 0
$script:Fehlschlaege = New-Object System.Collections.Generic.List[string]

# ACHTUNG: Die Bedingung läuft im Gültigkeitsbereich von Pruefe — Testvariablen dürfen deshalb
# nicht $ok oder $grund heißen.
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
  $script:FangErgebnis = $null
  $text = (& { $script:FangErgebnis = (& $Block) } *>&1 | Out-String)
  return [pscustomobject]@{ Text = $text; Ergebnis = $script:FangErgebnis }
}

# ---- Simuliertes System -----------------------------------------------------
# Test-PC am 2026-12-07 nach „Apply Factory Defaults" (Auszug)
function Neue-TestPcEinstellungen {
  $e = [ordered]@{}
  $e['Automatic BIOS Update Setting'] = '*Disable,Let user decide whether to install updates,Install all updates automatically'
  $e['Configure Legacy Support and Secure Boot'] = 'Legacy Support Enable and Secure Boot Disable,*Legacy Support Disable and Secure Boot Enable,Legacy Support Disable and Secure Boot Disable'
  $e['Enhanced BIOS Authentication Mode Actions Anti-Replay Counter'] = '0'
  $e['Legacy Boot Options'] = 'Disable,*Enable'
  $e['Native OS Firmware Update Service'] = 'Disable,*Enable'
  $e['Remote HP PC Hardware Diagnostics Last Execution Time Stamp'] = ''
  $e['Secure Platform Management Counter'] = '4294967295'
  $e['System BIOS Version'] = 'R21 Ver. 02.27.00  07/28/2026'
  $e['UEFI Boot Order'] = 'HDD:USB:1,HDD:M.2:1'
  $e['Video Memory Size'] = '*64 MB,128 MB,256 MB,512 MB'
  return $e
}
# Kassen-PC beim Kunden am 2026-11-26: Legacy wieder aktiv
function Neue-KassenPcEinstellungen {
  $e = Neue-TestPcEinstellungen
  $e['Configure Legacy Support and Secure Boot'] = '*Legacy Support Enable and Secure Boot Disable,Legacy Support Disable and Secure Boot Enable,Legacy Support Disable and Secure Boot Disable'
  return $e
}

function Setze-System([string]$Hersteller = 'HP', [string]$Startart = 'UEFI', $Einstellungen = $null, $WuSperre = $null) {
  $script:SimHersteller = $Hersteller
  $script:SimStartart = $Startart
  $script:SimBios = $(if ($Einstellungen) { $Einstellungen } else { Neue-TestPcEinstellungen })
  $script:SimWu = $WuSperre
  $script:SimBiosLesenWirft = $false
  $script:SimSetCode = 0
  $script:SetAufrufe = New-Object System.Collections.Generic.List[string]
  $script:WuGesetzt = 0
}

# Ersatz für die Systemzugriffe (gleiche Namen — die später definierte Funktion gewinnt)
function Get-FwHersteller { return $script:SimHersteller }
function Get-FwStartart { return $script:SimStartart }
function Get-FwSicherungsOrdner { return $script:SimOrdner }
function Get-FwJetzt { $script:SimUhr = $script:SimUhr.AddSeconds(1); return $script:SimUhr }
function Get-HpBiosEinstellungen {
  if ($script:SimBiosLesenWirft) { throw 'Zugriff verweigert' }
  $kopie = [ordered]@{}
  foreach ($k in $script:SimBios.Keys) { $kopie[$k] = $script:SimBios[$k] }
  return $kopie
}
function Set-HpBiosEinstellung([string]$Name, [string]$Wert) {
  $script:SetAufrufe.Add("$Name = $Wert")
  if ($script:SimSetCode -ne 0) { return $script:SimSetCode }
  # Wie das BIOS: die Auswahl wandert zum neuen Wert
  $teile = foreach ($t in ($script:SimBios[$Name] -split ',')) { $t.TrimStart('*') }
  $script:SimBios[$Name] = (@($teile | ForEach-Object { if ($_ -eq $Wert) { '*' + $_ } else { $_ } }) -join ',')
  return 0
}
function Get-WuTreiberSperre { return $script:SimWu }
function Set-WuTreiberSperre { $script:WuGesetzt++; $script:SimWu = 1 }

$script:SimUhr = Get-Date '2026-12-07T12:00:00'
$aufraeumen = @()
function Neuer-Ordner {
  $d = Join-Path ([System.IO.Path]::GetTempPath()) ('kassa-pcfw-test-' + [guid]::NewGuid().ToString('N'))
  $script:aufraeumen += $d
  return $d
}

# ---- Tests ------------------------------------------------------------------
Gruppe 'Werte lesen'
Pruefe 'aktuelle Auswahl aus HP-Aufzählung' { (Get-HpAktuellerWert 'Disable,*Enable') -eq 'Enable' }
Pruefe 'Auswahl am Anfang' { (Get-HpAktuellerWert '*64 MB,128 MB') -eq '64 MB' }
Pruefe 'Text ohne Auswahl bleibt' { (Get-HpAktuellerWert 'HDD:USB:1,HDD:M.2:1') -eq 'HDD:USB:1,HDD:M.2:1' }
Pruefe 'leerer Wert bleibt leer' { (Get-HpAktuellerWert '') -eq '' }
Pruefe 'Option vorhanden' { Test-HpHatOption 'Disable,*Enable' 'Disable' }
Pruefe 'Option fehlt' { -not (Test-HpHatOption 'Disable,*Enable' 'Auto') }
Pruefe 'HP erkannt' { (Test-FwIstHp 'HP') -and (Test-FwIstHp 'Hewlett-Packard') }
Pruefe 'anderer Hersteller kein HP' { -not (Test-FwIstHp 'LENOVO') -and -not (Test-FwIstHp 'Shuttle Inc.') }

Gruppe 'Plan'
$p = Get-HpBiosPlan (Neue-TestPcEinstellungen) 'UEFI'
Pruefe 'Test-PC: nur Firmware-Update-Dienst aus' { $p.Count -eq 1 -and $p[0].Name -eq 'Native OS Firmware Update Service' -and $p[0].Wert -eq 'Disable' }
$p = Get-HpBiosPlan (Neue-KassenPcEinstellungen) 'UEFI'
$namen = @($p | ForEach-Object { $_.Name })
Pruefe 'Kassen-PC: Legacy aus, Secure Boot bleibt aus' { $p | Where-Object { $_.Name -eq 'Configure Legacy Support and Secure Boot' -and $_.Wert -eq 'Legacy Support Disable and Secure Boot Disable' } }
Pruefe 'Kassen-PC: Legacy Boot Options aus' { $namen -contains 'Legacy Boot Options' }
$p = Get-HpBiosPlan (Neue-KassenPcEinstellungen) 'Legacy'
Pruefe 'Windows startet per Legacy: Legacy bleibt' { -not (@($p | ForEach-Object { $_.Name }) -contains 'Configure Legacy Support and Secure Boot') }
Pruefe 'Windows startet per Legacy: wird gemeldet' { Test-HpLegacyNurMelden (Neue-KassenPcEinstellungen) 'Legacy' }
Pruefe 'Startart unbekannt: Legacy bleibt' { -not (@(Get-HpBiosPlan (Neue-KassenPcEinstellungen) '' | ForEach-Object { $_.Name }) -contains 'Configure Legacy Support and Secure Boot') }
$e = Neue-TestPcEinstellungen; $e['Native OS Firmware Update Service'] = '*Disable,Enable'
Pruefe 'alles passt: leerer Plan' { (Get-HpBiosPlan $e 'UEFI').Count -eq 0 }
$e['Automatic BIOS Update Setting'] = 'Disable,*Install all updates automatically'
Pruefe 'automatische BIOS-Updates werden abgeschaltet' { (Get-HpBiosPlan $e 'UEFI')[0].Name -eq 'Automatic BIOS Update Setting' }
$e = [ordered]@{ 'Native OS Firmware Update Service' = '*Enable' }
Pruefe 'ohne Option Disable keine Änderung' { (Get-HpBiosPlan $e 'UEFI').Count -eq 0 }
Pruefe 'älteres BIOS ohne die Einstellungen: leerer Plan' { (Get-HpBiosPlan ([ordered]@{ 'Video Memory Size' = '*64 MB' }) 'UEFI').Count -eq 0 }

Gruppe 'Stand vergleichen'
$alt = Neue-TestPcEinstellungen
$neu = Neue-TestPcEinstellungen
Pruefe 'Text hin und zurück' { $r = Read-BiosStand (Format-BiosStand $alt); (Compare-BiosStand $alt $r).Count -eq 0 -and $r['Remote HP PC Hardware Diagnostics Last Execution Time Stamp'] -eq '' }
$neu['Secure Platform Management Counter'] = '17'
$neu['Remote HP PC Hardware Diagnostics Last Execution Time Stamp'] = '2026/12/07'
Pruefe 'Zähler und Zeitstempel zählen nicht' { (Compare-BiosStand $alt $neu).Count -eq 0 }
$neu['Configure Legacy Support and Secure Boot'] = '*Legacy Support Enable and Secure Boot Disable,Legacy Support Disable and Secure Boot Enable'
$neu['Neue Einstellung'] = '*An,Aus'
$neu.Remove('Video Memory Size')
$d = Compare-BiosStand $alt $neu
Pruefe 'Änderung mit alter und neuer Auswahl' { $d -contains 'Configure Legacy Support and Secure Boot: Legacy Support Disable and Secure Boot Enable -> Legacy Support Enable and Secure Boot Disable' }
Pruefe 'neue Einstellung' { $d -contains 'Neue Einstellung: neu = An' }
Pruefe 'entfernte Einstellung' { $d -contains 'Video Memory Size: entfernt' }

# Test-PC am 2026-12-07: mehrzeilige Werte meldete der zweite Lauf fälschlich als Änderung
$m = Neue-TestPcEinstellungen
$m['HP_Disk0MapForUefiBootOrder'] = "PciRoot(0x0)/Pci(0x14,0x0)`nPciRoot(0x0)/Pci(0x1B,0x0)/Pci(0x0,0x0)/NVMe(0x1,00-00)`nPciRoot(0x0)/Pci(0x1F,0x6)/MAC(BCE92F86DE65,0x0)"
$m['Mehrzeilig'] = "erste Zeile`r`nzweite Zeile"
$gelesen = Read-BiosStand (Format-BiosStand $m)
Pruefe 'mehrzeiliger Wert: eine Zeile in der Datei' { (Format-BiosStand $m) -match 'Mehrzeilig = erste Zeile\\nzweite Zeile(\r|$)' }
Pruefe 'mehrzeiliger Wert: Datei gegen BIOS ohne Abweichung' { (Compare-BiosStand $gelesen $m).Count -eq 0 }
$m2 = Neue-TestPcEinstellungen; foreach ($k in $m.Keys) { $m2[$k] = $m[$k] }; $m2['Mehrzeilig'] = "erste Zeile`nANDERE Zeile"
Pruefe 'mehrzeiliger Wert: echte Änderung wird erkannt' { (Compare-BiosStand $gelesen $m2).Count -eq 1 }
# Datei im alten Format (v0.8.103): Folgezeilen fehlen beim Lesen
$alteDatei = "HP_Disk0MapForUefiBootOrder = PciRoot(0x0)/Pci(0x14,0x0)`r`nPciRoot(0x0)/Pci(0x1B,0x0)`r`nSystem BIOS Version = R21 Ver. 02.27.00  07/28/2026"
$m3 = [ordered]@{ 'HP_Disk0MapForUefiBootOrder' = $m['HP_Disk0MapForUefiBootOrder']; 'System BIOS Version' = 'R21 Ver. 02.27.00  07/28/2026' }
Pruefe 'Boot-Geräte-Liste zählt nicht als Änderung (auch alte Datei)' { (Compare-BiosStand (Read-BiosStand $alteDatei) $m3).Count -eq 0 }

Gruppe 'Ablauf: Test-PC, erster Lauf'
Setze-System
$script:SimOrdner = Neuer-Ordner
$a = Fange-Ausgabe { Invoke-FirmwareSchutz }
$r = $a.Ergebnis
Pruefe 'Windows-Update-Sperre gesetzt' { $r.WuSperre -eq 'gesetzt' -and $script:WuGesetzt -eq 1 }
Pruefe 'genau der Firmware-Update-Dienst geändert' { $script:SetAufrufe.Count -eq 1 -and $script:SetAufrufe[0] -eq 'Native OS Firmware Update Service = Disable' }
Pruefe 'Ergebnis: Änderung, Neustart nötig' { $r.Aenderungen.Count -eq 1 -and $r.NeustartNoetig }
Pruefe 'keine Abweichung beim ersten Lauf' { $r.Abweichungen.Count -eq 0 }
Pruefe 'BIOS-Version angezeigt' { $a.Text -match 'R21 Ver\. 02\.27\.00' }
Pruefe 'erster und letzter Stand gesichert' { (Test-Path (Join-Path $script:SimOrdner 'erster-stand.txt')) -and (Test-Path (Join-Path $script:SimOrdner 'letzter-stand.txt')) }
Pruefe 'gesicherter Stand enthält die eigene Änderung' { ([IO.File]::ReadAllText((Join-Path $script:SimOrdner 'letzter-stand.txt'))) -match 'Native OS Firmware Update Service = \*Disable,Enable' }
Pruefe 'eine Zeitpunkt-Datei' { @(Get-ChildItem $script:SimOrdner -Filter 'stand-*.txt').Count -eq 1 }

Gruppe 'Ablauf: zweiter Lauf ohne Änderung'
$a = Fange-Ausgabe { Invoke-FirmwareSchutz }
$r = $a.Ergebnis
Pruefe 'Sperre war schon gesetzt' { $r.WuSperre -eq 'war gesetzt' -and $script:WuGesetzt -eq 1 }
Pruefe 'nichts mehr zu ändern' { $script:SetAufrufe.Count -eq 1 -and $r.Aenderungen.Count -eq 0 -and -not $r.NeustartNoetig }
Pruefe 'eigene Änderung nicht als Abweichung' { $r.Abweichungen.Count -eq 0 }
Pruefe 'keine neue Zeitpunkt-Datei' { @(Get-ChildItem $script:SimOrdner -Filter 'stand-*.txt').Count -eq 1 }
Pruefe 'meldet: passt' { $a.Text -match 'BIOS-Einstellungen passen' }

Gruppe 'Ablauf: BIOS-Update hat Einstellungen verstellt'
$script:SimBios['Configure Legacy Support and Secure Boot'] = '*Legacy Support Enable and Secure Boot Disable,Legacy Support Disable and Secure Boot Enable,Legacy Support Disable and Secure Boot Disable'
$script:SimBios['Native OS Firmware Update Service'] = 'Disable,*Enable'
$script:SimBios['System BIOS Version'] = 'R21 Ver. 02.28.00  11/30/2026'
$a = Fange-Ausgabe { Invoke-FirmwareSchutz }
$r = $a.Ergebnis
Pruefe 'Abweichungen gemeldet (Legacy, Dienst, Version)' { $r.Abweichungen.Count -eq 3 -and $a.Text -match 'seit dem letzten Lauf' }
Pruefe 'Legacy wieder aus, Dienst wieder aus' { ($script:SetAufrufe -contains 'Configure Legacy Support and Secure Boot = Legacy Support Disable and Secure Boot Disable') -and ($script:SetAufrufe -contains 'Legacy Boot Options = Disable') -and @($script:SetAufrufe | Where-Object { $_ -eq 'Native OS Firmware Update Service = Disable' }).Count -eq 2 }
Pruefe 'Hinweis auf zweiten Neustart' { $a.Text -match 'zweiten' }
Pruefe 'erster Stand unverändert' { ([IO.File]::ReadAllText((Join-Path $script:SimOrdner 'erster-stand.txt'))) -match '02\.27\.00' }
Pruefe 'neue Zeitpunkt-Datei' { @(Get-ChildItem $script:SimOrdner -Filter 'stand-*.txt').Count -eq 2 }

Gruppe 'Nur prüfen'
Setze-System -Einstellungen (Neue-KassenPcEinstellungen)
$script:SimOrdner = Neuer-Ordner
$a = Fange-Ausgabe { Invoke-FirmwareSchutz -NurPruefen }
$r = $a.Ergebnis
Pruefe 'nichts gesetzt' { $script:SetAufrufe.Count -eq 0 -and $script:WuGesetzt -eq 0 }
Pruefe 'Sperre fehlt gemeldet' { $r.WuSperre -eq 'fehlt' }
Pruefe 'geplante Änderungen angezeigt' { $a.Text -match 'Würde setzen: Configure Legacy Support' -and $a.Text -match 'Würde setzen: Native OS Firmware' }
Pruefe 'keine Dateien geschrieben' { -not (Test-Path $script:SimOrdner) }
# Test-PC am 2026-12-07: Sperre und Dienst schon von Hand gesetzt
$e = Neue-TestPcEinstellungen; $e['Native OS Firmware Update Service'] = '*Disable,Enable'
Setze-System -Einstellungen $e -WuSperre 1
$a = Fange-Ausgabe { Invoke-FirmwareSchutz -NurPruefen }
Pruefe 'nichts zu tun: meldet auch im Prüfmodus, dass alles passt' { $a.Text -match 'BIOS-Einstellungen passen' -and $a.Text -notmatch 'Würde setzen' -and $a.Ergebnis.WuSperre -eq 'war gesetzt' }

Gruppe 'Sonderfälle'
Setze-System -Hersteller 'LENOVO'
$script:SimOrdner = Neuer-Ordner
$r = (Fange-Ausgabe { Invoke-FirmwareSchutz }).Ergebnis
Pruefe 'kein HP: nur die Windows-Update-Sperre' { $r.Hp -eq 'kein HP' -and $r.WuSperre -eq 'gesetzt' -and $script:SetAufrufe.Count -eq 0 }

Setze-System
$script:SimBiosLesenWirft = $true
$r = (Fange-Ausgabe { Invoke-FirmwareSchutz }).Ergebnis
Pruefe 'HP-WMI nicht lesbar: kein Abbruch' { $r.Hp -eq 'nicht lesbar' -and $r.WuSperre -eq 'gesetzt' }

Setze-System
$script:SimOrdner = Neuer-Ordner
$script:SimSetCode = 6
$a = Fange-Ausgabe { Invoke-FirmwareSchutz }
$r = $a.Ergebnis
Pruefe 'BIOS-Passwort: Fehlschlag gemeldet, kein Neustart' { $r.Fehlschlaege.Count -eq 1 -and -not $r.NeustartNoetig -and $a.Text -match 'BIOS-Passwort' }

Setze-System
function Set-WuTreiberSperre { throw 'Zugriff verweigert' }
$script:SimOrdner = Neuer-Ordner
$r = (Fange-Ausgabe { Invoke-FirmwareSchutz }).Ergebnis
Pruefe 'Registry nicht schreibbar: HP-Teil läuft trotzdem' { $r.WuSperre -eq 'fehler' -and $r.Aenderungen.Count -eq 1 }

Gruppe 'Installer-Schritt'
Setze-System
$script:SimOrdner = Neuer-Ordner
$r = (Fange-Ausgabe { Invoke-FirmwareSchutzImInstaller -Ohne }).Ergebnis
Pruefe '-Ohne: nichts passiert' { $null -eq $r -and $script:SetAufrufe.Count -eq 0 }
function Invoke-FirmwareSchutz { throw 'kaputt' }
$a = Fange-Ausgabe { Invoke-FirmwareSchutzImInstaller }
Pruefe 'Fehler bricht den Installer nicht ab' { $null -eq $a.Ergebnis -and $a.Text -match 'Firmware-Schutz übersprungen' }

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
