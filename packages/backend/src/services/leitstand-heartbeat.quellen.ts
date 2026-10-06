/**
 * Leitstand-Heartbeat — Quellen (I/O): sammelt die Rohdaten für den Payload-Bauer.
 *
 * Jede Quelle ist für sich abgesichert: scheitert eine, ist ihr Feld `null` („unbekannt") und
 * fehlt in der Meldung — die übrigen Quellen sind davon nicht betroffen. Ist die Datenbank nicht
 * erreichbar, wird genau das gemeldet (`db.ok = false`) und alles, was an der Datenbank hängt,
 * entfällt. Jede Datenbank-Abfrage hat ein Zeitlimit, damit eine hängende Verbindung die Meldung
 * nicht aufhält.
 *
 * Gelesen wird AUSSCHLIESSLICH, was für die Meldung gebraucht wird, und nur in der Form, die der
 * Datenschutz-Grundsatz erlaubt: keine Beträge, keine Belegnummern oder -inhalte (von den Belegen
 * nur der Zeitstempel des letzten), keine Kunden-/Gäste-/Personendaten, keine Geheimnisse (aus den
 * Kassen-Zeilen werden nur die benötigten Spalten gelesen, nie `select *`), keine Geräte-IPs.
 *
 * Woher kommt was:
 *   Datenbank            SELECT 1 (Latenz), Mandanten + Kassen, letzter Beleg je Kasse
 *   Sicherungen          Tabellen db_sicherungen / dep_sicherungen (wie /api/monitoring/status)
 *   Off-Site-Sicherung   Statusdateien des Backup-Containers (`disabled`, `last-success`) im
 *                        schreibgeschützt eingehängten Volume BACKUP_STATUS_DIR
 *   Drucker              Cache des Drucker-Keep-Alive (drucker-keepalive.service)
 *   Zahlterminal         Konfiguration der Kasse + letzter Verbindungsversuch (zvt.service)
 *   Bonierung            bonier_bestellungen der letzten 15 Minuten (nur gezählt)
 *   Update               Heartbeat-Datei des Updaters im Kontroll-Volume; verfügbare Version von GitHub
 *   Fernwartung          Statusdatei des Installers (services/fernwartung-status.ts)
 *   Speicher             os.freemem(); Platte nur dort, wo die Messung im Container stimmt
 */

import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { and, asc, desc, eq, gte, isNotNull, sql } from 'drizzle-orm'
import {
  BonierungErgebnisSchema,
  LEITSTAND_MAX_EINTRAEGE,
  bonierFehlschlaege,
  type LeitstandOs,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { belege, bonierBestellungen, kassen, mandanten } from '../db/schema.js'
import { holeDruckerKeepAliveStatus } from './drucker-keepalive.service.js'
import { leseFernwartungStatus } from './fernwartung-status.js'
import { holeBackupStatus, holeSpeicherStatus, type StatfsFn } from './monitoring.service.js'
import { holeZvtVerbindung } from './zvt/zvt.service.js'
import {
  BONIERFEHLER_FENSTER_MS,
  type RohBonierfehler,
  type RohDaten,
  type RohDrucker,
  type RohKasse,
  type RohOffsite,
  type RohSpeicher,
} from './leitstand-heartbeat.payload.js'

/** Zeitlimit je Datenbank-Abfrage */
export const DB_ZEITLIMIT_MS = 5_000

export interface QuellenOptionen {
  db:                  Db
  /** Version der Kassa (package.json) */
  version:             string
  /** Sicherungsverzeichnis — Messpunkt für den freien Platz (liegt auf der Datenplatte) */
  dbBackupDir:         string
  dbBackupMaxStunden:  number
  depBackupMaxStunden: number
  /** Aus der Umgebung (installerseitig gesetzt): Rechnername und Betriebssystem des Wirts */
  hostname?:           string | undefined
  os?:                 string | undefined
  /** Verzeichnisse; ohne Angabe die Standardwerte der Umgebung (wie system.route.ts) */
  backupStatusDir?:      string | undefined
  updateControlDir?:     string | undefined
  fernwartungStatusDir?: string | undefined
  /** Nur für Tests */
  statfsFn?:           StatfsFn | undefined
  jetzt?:              (() => Date) | undefined
  /** Neueste bekannte Version der Kassa (ohne Netzzugriff; Standard: unbekannt) */
  holeVerfuegbareVersion?: (() => string | null) | undefined
  /** Nur für Tests: Kernel-Kennung und Container-Erkennung */
  kernelRelease?:      string | undefined
  imContainer?:        boolean | undefined
}

// ---------------------------------------------------------------------------
// Kleine Helfer
// ---------------------------------------------------------------------------

/** Lässt ein Versprechen nach `ms` scheitern (das Original läuft weiter, wird aber abgefangen). */
export function mitZeitlimit<T>(versprechen: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Zeitüberschreitung')), ms)
    timer.unref?.()
    versprechen.then(
      (wert) => { clearTimeout(timer); resolve(wert) },
      (fehler) => { clearTimeout(timer); reject(fehler) },
    )
  })
}

/** Führt eine Quelle aus; jeder Fehler (auch Zeitlimit) ergibt „unbekannt". */
async function versuche<T>(quelle: () => Promise<T>): Promise<T | null> {
  try { return await quelle() } catch { return null }
}

const ALS_OS: Record<string, LeitstandOs> = { windows: 'windows', linux: 'linux', andere: 'andere' }

/** Läuft das Backend in einem Container? (Dann sind Rechnername und Betriebssystem die des Containers.) */
export function laeuftImContainer(): boolean {
  return existsSync('/.dockerenv')
}

/**
 * Rechnername und Betriebssystem der Box.
 *
 * Im Container sind `os.hostname()` (die Container-ID) und `process.platform` („linux", auch auf
 * einem Windows-PC mit Docker Desktop) NICHT die der Box — dort kommen die Werte vom Installer
 * (LEITSTAND_HOSTNAME / LEITSTAND_OS in der .env), und ohne sie bleiben die Felder weg. Läuft das
 * Backend direkt auf dem Rechner, sind die Werte des Prozesses die richtigen.
 */
export function ermittleBoxIdentitaet(
  hostnameEnv: string | undefined,
  osEnv:       string | undefined,
  imContainer: boolean,
): { hostname: string | null; os: LeitstandOs | null } {
  const hostname = (hostnameEnv ?? '').trim() || (imContainer ? null : os.hostname() || null)
  const gesetzt = ALS_OS[(osEnv ?? '').trim().toLowerCase()]
  const eigenes: LeitstandOs = process.platform === 'win32' ? 'windows' : process.platform === 'linux' ? 'linux' : 'andere'
  return { hostname, os: gesetzt ?? (imContainer ? null : eigenes) }
}

/**
 * Ist die Messung des freien Plattenplatzes im Container die der Platte der Box?
 *
 * Nein, wenn der Container in einer virtuellen Maschine läuft (Docker Desktop unter Windows/macOS:
 * Kernel „…microsoft-standard-WSL2" bzw. „…linuxkit"): `statfs` sieht dort die virtuelle Platte der
 * VM (meist 1 TB groß, fast leer), nicht die Platte des Windows-PCs — „95 % frei" bei 5 % echtem
 * Platz wäre eine falsche Entwarnung. Auf einem Linux-Wirt (Mini-PC, Raspberry Pi) liegt das Volume
 * dagegen auf der Datenplatte selbst. Dasselbe gilt für ein vom Installer gemeldetes Windows/macOS.
 * Außerhalb eines Containers misst `statfs` die echte Platte.
 */
export function plattenmessungVerlaesslich(boxOs: LeitstandOs | null, kernelRelease: string, imContainer: boolean): boolean {
  if (!imContainer) return true
  if (boxOs === 'windows' || boxOs === 'andere') return false
  return !/microsoft|wsl|linuxkit|docker-desktop|moby-?desktop/i.test(kernelRelease)
}

// ---------------------------------------------------------------------------
// Dateien: Off-Site-Sicherung, Updater
// ---------------------------------------------------------------------------

async function leseKleineDatei(pfad: string, maxBytes = 256): Promise<string | null> {
  try {
    const info = await stat(pfad)
    if (!info.isFile() || info.size > maxBytes) return null
    return (await readFile(pfad, 'utf8')).trim()
  } catch {
    return null
  }
}

async function istDatei(pfad: string): Promise<boolean> {
  try { return (await stat(pfad)).isFile() } catch { return false }
}

/**
 * Zustand der Off-Site-Sicherung (restic) aus den Statusdateien des Backup-Containers:
 *   `disabled`      → bewusst aus
 *   `last-success`  → Unix-Sekunden der letzten erfolgreichen Sicherung
 * Nur belegte Zustände werden gemeldet: ohne eine der beiden Dateien (oder ohne eingehängtes
 * Verzeichnis) ist der Zustand unbekannt → `null`.
 */
export async function leseOffsiteStatus(verzeichnis: string | undefined, jetzt: Date): Promise<RohOffsite | null> {
  if (!verzeichnis) return null
  if (await istDatei(join(verzeichnis, 'disabled'))) return { aktiv: false, alterStunden: null, letzteAm: null }
  const text = await leseKleineDatei(join(verzeichnis, 'last-success'))
  if (!text || !/^\d{9,11}$/.test(text)) return null
  const letzte = new Date(Number(text) * 1000)
  // Plausibel? (nach 2020, höchstens einen Tag in der Zukunft)
  if (letzte.getTime() < Date.UTC(2020, 0, 1) || letzte.getTime() > jetzt.getTime() + 86_400_000) return null
  return {
    aktiv:        true,
    alterStunden: Math.max(0, (jetzt.getTime() - letzte.getTime()) / 3_600_000),
    letzteAm:     letzte,
  }
}

/** Läuft der Updater-Dienst? (frischer Heartbeat < 30 s im Kontroll-Volume — wie system.route.ts) */
export async function leseUpdaterLaeuft(verzeichnis: string, jetzt: Date): Promise<boolean> {
  const text = await leseKleineDatei(join(verzeichnis, 'heartbeat'))
  if (!text) return false
  const alter = jetzt.getTime() - new Date(text).getTime()
  return Number.isFinite(alter) && alter >= 0 && alter < 30_000
}

// ---------------------------------------------------------------------------
// Datenbank
// ---------------------------------------------------------------------------

async function messeDb(db: Db): Promise<{ ok: boolean; latenzMs: number | null }> {
  const t0 = Date.now()
  try {
    await mitZeitlimit(db.execute(sql`SELECT 1`), DB_ZEITLIMIT_MS)
    return { ok: true, latenzMs: Date.now() - t0 }
  } catch {
    return { ok: false, latenzMs: null }
  }
}

interface MandantZeile { id: string; firmenname: string }

async function ladeMandanten(db: Db): Promise<MandantZeile[]> {
  return mitZeitlimit(
    db.select({ id: mandanten.id, firmenname: mandanten.firmenname })
      .from(mandanten)
      .where(eq(mandanten.status, 'aktiv'))
      .orderBy(asc(mandanten.firmenname)),
    DB_ZEITLIMIT_MS,
  )
}

/**
 * Aktive Kassen aktiver Mandanten. Gelesen werden nur die Spalten, die in die Meldung
 * einfließen (oder daraus einen Wahrheitswert machen) — kein `select *`: die Zeile enthält den
 * verschlüsselten Signaturschlüssel, Zugangsdaten und die Adresse des Kartenterminals.
 */
async function ladeKassen(db: Db): Promise<RohKasse[]> {
  const zeilen = await mitZeitlimit(
    db.select({
      id:                 kassen.id,
      mandantId:          kassen.mandantId,
      firmenname:         mandanten.firmenname,
      kassenId:           kassen.kassenId,
      bezeichnung:        kassen.bezeichnung,
      seeAusgefallenSeit: kassen.seeAusgefallenSeit,
      seeGueltigBis:      kassen.seeGueltigBis,
      foRegistriert:      kassen.bei_fo_registriert,
      zvtAktiv:           kassen.zvtAktiv,
      zvtIp:              kassen.zvtIp,
    })
      .from(kassen)
      .innerJoin(mandanten, eq(kassen.mandantId, mandanten.id))
      .where(and(eq(kassen.status, 'aktiv'), eq(mandanten.status, 'aktiv')))
      .orderBy(asc(mandanten.firmenname), asc(kassen.kassenId))
      .limit(LEITSTAND_MAX_EINTRAEGE),
    DB_ZEITLIMIT_MS,
  )

  return Promise.all(zeilen.map(async (z): Promise<RohKasse> => {
    // Zeitstempel des letzten Belegs (nur dieser): die laufende Nummer ist je Kasse lückenlos
    // aufsteigend, der Unique-Index (kasse_id, beleg_nummer) macht das zu einem Index-Zugriff
    // statt eines Durchlaufs über alle Belege. undefined = Abfrage gescheitert → Feld fehlt.
    let letzterBelegAm: Date | null | undefined
    try {
      const [b] = await mitZeitlimit(
        db.select({ am: belege.belegDatum }).from(belege)
          .where(eq(belege.kasseId, z.id)).orderBy(desc(belege.belegNummer)).limit(1),
        DB_ZEITLIMIT_MS,
      )
      letzterBelegAm = b ? b.am : null
    } catch {
      letzterBelegAm = undefined
    }
    const terminalDa = z.zvtAktiv && !!z.zvtIp && z.zvtIp.trim().toLowerCase() !== 'stub'
    const verbindung = terminalDa ? holeZvtVerbindung(z.id) : null
    return {
      mandantId:          z.mandantId,
      firmenname:         z.firmenname,
      kassenId:           z.kassenId,
      bezeichnung:        z.bezeichnung,
      letzterBelegAm,
      seeAusgefallenSeit: z.seeAusgefallenSeit,
      seeGueltigBis:      z.seeGueltigBis,
      foRegistriert:      z.foRegistriert,
      zvtKonfiguriert:    terminalDa,
      zvtVerbindung:      verbindung,
    }
  }))
}

/**
 * Bonierungen der letzten 15 Minuten, bei denen mindestens ein Ziel (KDS-Station oder
 * Bonierdrucker) den Bon nicht bekam. Aus dem gespeicherten Ergebnis wird nur GEZÄHLT.
 */
async function ladeBonierfehler(db: Db, jetzt: Date): Promise<RohBonierfehler | null> {
  const ab = new Date(jetzt.getTime() - BONIERFEHLER_FENSTER_MS)
  const zeilen = await mitZeitlimit(
    db.select({ ergebnis: bonierBestellungen.ergebnis, am: bonierBestellungen.updatedAt })
      .from(bonierBestellungen)
      .where(and(gte(bonierBestellungen.updatedAt, ab), isNotNull(bonierBestellungen.ergebnis)))
      .limit(1000),
    DB_ZEITLIMIT_MS,
  )
  let anzahl = 0
  let seit: Date | null = null
  let nurBackup = true
  for (const z of zeilen) {
    const e = BonierungErgebnisSchema.safeParse(z.ergebnis)
    if (!e.success) continue
    const fehlend = bonierFehlschlaege(e.data)
    if (fehlend.length === 0) continue
    anzahl++
    if (!seit || z.am < seit) seit = z.am
    if (fehlend.some((f) => !f.istBackup)) nurBackup = false
  }
  return anzahl > 0 && seit ? { anzahl, seit, nurBackup } : null
}

// ---------------------------------------------------------------------------
// Alles zusammen
// ---------------------------------------------------------------------------

export async function sammleRohdaten(o: QuellenOptionen): Promise<RohDaten> {
  const jetzt           = (o.jetzt ?? (() => new Date()))()
  const imContainer     = o.imContainer ?? laeuftImContainer()
  const identitaet      = ermittleBoxIdentitaet(o.hostname, o.os, imContainer)
  const kontrollDir     = o.updateControlDir ?? process.env.UPDATE_CONTROL_DIR ?? '/control'
  const fernwartungDir  = o.fernwartungStatusDir ?? process.env.FERNWARTUNG_STATUS_DIR ?? process.env.UPDATE_CONTROL_DIR ?? '/control'
  const backupStatusDir = o.backupStatusDir ?? process.env.BACKUP_STATUS_DIR

  // Alles, was nicht an der Datenbank hängt, parallel
  const [dbMessung, offsite, updaterLaeuft, fernwartung, platte] = await Promise.all([
    messeDb(o.db),
    versuche(() => leseOffsiteStatus(backupStatusDir, jetzt)),
    versuche(() => leseUpdaterLaeuft(kontrollDir, jetzt)),
    versuche(async () => {
      const s = await leseFernwartungStatus(fernwartungDir)
      return s.eingerichtet && s.anbieter && s.id ? { anbieter: s.anbieter, id: s.id } : null
    }),
    versuche(() => holeSpeicherStatus(o.dbBackupDir, ...(o.statfsFn ? [o.statfsFn] : []))),
  ])

  const ramFrei = os.freemem()
  const speicher: RohSpeicher = {
    ramFreiMb:          Number.isFinite(ramFrei) ? ramFrei / 1_048_576 : null,
    plattenFreiProzent: null,
    plattenZustand:     null,
  }
  if (platte && platte.zustand !== 'unbekannt' && platte.freiProzent !== null
      && plattenmessungVerlaesslich(identitaet.os, o.kernelRelease ?? os.release(), imContainer)) {
    speicher.plattenFreiProzent = platte.freiProzent
    speicher.plattenZustand     = platte.zustand
  }

  // Alles, was die Datenbank braucht — nur, wenn sie antwortet
  let mandantenZeilen: MandantZeile[] | null = null
  let kassenListe:     RohKasse[] | null = null
  let bonierfehler:    RohBonierfehler | null = null
  let sicherungen: RohDaten['sicherungen'] = { db: null, dep: null, offsite }
  if (dbMessung.ok) {
    ;[mandantenZeilen, kassenListe, bonierfehler] = await Promise.all([
      versuche(() => ladeMandanten(o.db)),
      versuche(() => ladeKassen(o.db)),
      versuche(() => ladeBonierfehler(o.db, jetzt)),
    ])
    const backups = await versuche(() =>
      mitZeitlimit(holeBackupStatus(o.db, o.dbBackupMaxStunden, o.depBackupMaxStunden), DB_ZEITLIMIT_MS))
    if (backups) {
      const alsDatum = (iso: string | null): Date | null => (iso ? new Date(iso) : null)
      sicherungen = {
        db:  { zustand: backups.dbBackup.zustand, alterStunden: backups.dbBackup.alterStunden,
               letzteAm: alsDatum(backups.dbBackup.letzteSicherung), maxStunden: o.dbBackupMaxStunden },
        dep: { zustand: backups.depBackup.zustand, alterStunden: backups.depBackup.alterStunden,
               letzteAm: alsDatum(backups.depBackup.letzteSicherung), maxStunden: o.depBackupMaxStunden },
        offsite,
      }
    }
  }

  // Drucker: Ergebnis des letzten Keep-Alive-Pings (nur Bezeichnung und Zustand verlassen den Dienst)
  let drucker: RohDrucker[] | null = null
  if (mandantenZeilen) {
    const liste: RohDrucker[] = []
    for (const m of mandantenZeilen) {
      for (const s of holeDruckerKeepAliveStatus(m.id)) {
        liste.push({
          mandantId:  m.id,
          firmenname: m.firmenname,
          name:       s.name,
          schluessel: `${s.ip}:${s.port}`,
          ok:         s.ok,
          geprueftAm: new Date(s.geprueftAm),
        })
      }
    }
    drucker = liste.length > 0 ? liste : null
  }

  let verfuegbareVersion: string | null = null
  try { verfuegbareVersion = o.holeVerfuegbareVersion?.() ?? null } catch { verfuegbareVersion = null }

  const laufzeit = os.uptime()
  return {
    jetzt,
    box: {
      version:          o.version,
      hostname:         identitaet.hostname,
      os:               identitaet.os,
      laufzeitSekunden: Number.isFinite(laufzeit) ? Math.floor(laufzeit) : null,
    },
    db:              dbMessung,
    kassen:          kassenListe,
    mandantenAnzahl: mandantenZeilen ? mandantenZeilen.length : null,
    sicherungen,
    drucker,
    bonierfehler,
    update:          { verfuegbareVersion, updaterLaeuft },
    fernwartung,
    speicher,
  }
}
