/**
 * Leitstand-Heartbeat — Quellen (Dateien, Umgebung, Zeitlimits), ohne echte Datenbank.
 *
 * Die Abfragen gegen PostgreSQL (Kassen, letzter Beleg, Bonierungen, Sicherungen) prüft der
 * Integrationstest tests/integration/leitstand-heartbeat.test.ts. Hier: Off-Site-Status und
 * Updater aus Dateien, Rechnername/Betriebssystem im Container, die Frage, ob der freie
 * Plattenplatz im Container stimmt, und dass keine Quelle die übrigen mitreißt.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../src/db/client.js'
import {
  DB_ZEITLIMIT_MS,
  ermittleBoxIdentitaet,
  leseOffsiteStatus,
  leseUpdaterLaeuft,
  mitZeitlimit,
  plattenmessungVerlaesslich,
  sammleRohdaten,
  type QuellenOptionen,
} from '../src/services/leitstand-heartbeat.quellen.js'

const JETZT = new Date('2026-10-06T12:00:00.000Z')
const epoch = (d: Date) => String(Math.floor(d.getTime() / 1000))

let ordner: string
beforeEach(() => {
  ordner = mkdtempSync(join(tmpdir(), 'kassa-leitstand-quellen-'))
  mkdirSync(join(ordner, 'backup-status'))
  mkdirSync(join(ordner, 'control'))
})

/** Ersatz für statfs: Gesamtgröße und freier Platz in GiB */
const platte = (gesamtGb: number, freiGb: number) =>
  async () => ({ bsize: 1, blocks: gesamtGb * 1024 ** 3, bavail: freiGb * 1024 ** 3 })
afterEach(() => { rmSync(ordner, { recursive: true, force: true }); vi.useRealTimers() })

function unterordner(name: string): string {
  const d = join(ordner, name)
  mkdirSync(d, { recursive: true })
  return d
}

describe('leseOffsiteStatus (Statusdateien des Backup-Containers)', () => {
  it('last-success: aktiv, Alter in Stunden', async () => {
    const d = unterordner('s1')
    writeFileSync(join(d, 'last-success'), epoch(new Date(JETZT.getTime() - 3.5 * 3_600_000)) + '\n')
    const s = await leseOffsiteStatus(d, JETZT)
    expect(s).toMatchObject({ aktiv: true })
    expect(s!.alterStunden).toBeCloseTo(3.5, 2)
    expect(s!.letzteAm!.toISOString()).toBe('2026-10-06T08:30:00.000Z')
  })

  it('disabled: bewusst aus (kein Alter)', async () => {
    const d = unterordner('s2')
    writeFileSync(join(d, 'disabled'), '')
    expect(await leseOffsiteStatus(d, JETZT)).toEqual({ aktiv: false, alterStunden: null, letzteAm: null })
  })

  it('disabled hat Vorrang vor einer alten last-success', async () => {
    const d = unterordner('s3')
    writeFileSync(join(d, 'disabled'), '')
    writeFileSync(join(d, 'last-success'), epoch(JETZT))
    expect((await leseOffsiteStatus(d, JETZT))!.aktiv).toBe(false)
  })

  it('weder noch (erster Lauf läuft noch / Dienst fehlt), nicht lesbar oder unplausibel → unbekannt', async () => {
    const leer = unterordner('s4')
    expect(await leseOffsiteStatus(leer, JETZT)).toBeNull()
    expect(await leseOffsiteStatus(join(ordner, 'gibt-es-nicht'), JETZT)).toBeNull()
    expect(await leseOffsiteStatus(undefined, JETZT)).toBeNull()

    const faelle: Array<[string, string]> = [
      ['müll', 'gestern'], ['leer', ''], ['zu kurz', '12345'], ['zu lang', '123456789012'],
      ['vor 2020', '1500000000'], ['in der Zukunft', epoch(new Date(JETZT.getTime() + 3 * 86_400_000))],
      ['mit Zusatz', epoch(JETZT) + ' x'],
    ]
    for (const [name, inhalt] of faelle) {
      const d = unterordner(`s5-${name.replace(/\W/g, '_')}`)
      writeFileSync(join(d, 'last-success'), inhalt)
      expect(await leseOffsiteStatus(d, JETZT), name).toBeNull()
    }
  })

  it('last-success als Verzeichnis oder riesige Datei wird nicht gelesen', async () => {
    const d = unterordner('s6')
    mkdirSync(join(d, 'last-success'))
    expect(await leseOffsiteStatus(d, JETZT)).toBeNull()
    const d2 = unterordner('s7')
    writeFileSync(join(d2, 'last-success'), '1'.repeat(10_000))
    expect(await leseOffsiteStatus(d2, JETZT)).toBeNull()
  })

  it('ein leicht in der Zukunft liegender Wert (Uhrabweichung) ergibt Alter 0', async () => {
    const d = unterordner('s8')
    writeFileSync(join(d, 'last-success'), epoch(new Date(JETZT.getTime() + 60_000)))
    expect((await leseOffsiteStatus(d, JETZT))!.alterStunden).toBe(0)
  })
})

describe('leseUpdaterLaeuft (Heartbeat des Updaters)', () => {
  const mitHeartbeat = (inhalt: string) => {
    const d = unterordner(`u-${Math.random().toString(36).slice(2)}`)
    writeFileSync(join(d, 'heartbeat'), inhalt)
    return d
  }
  it('frisch (< 30 s) → true', async () => {
    expect(await leseUpdaterLaeuft(mitHeartbeat(new Date(JETZT.getTime() - 10_000).toISOString() + '\n'), JETZT)).toBe(true)
  })
  it('alt (≥ 30 s), Müll, leer, Zukunft oder fehlende Datei → false', async () => {
    expect(await leseUpdaterLaeuft(mitHeartbeat(new Date(JETZT.getTime() - 31_000).toISOString()), JETZT)).toBe(false)
    expect(await leseUpdaterLaeuft(mitHeartbeat('kein Datum'), JETZT)).toBe(false)
    expect(await leseUpdaterLaeuft(mitHeartbeat(''), JETZT)).toBe(false)
    expect(await leseUpdaterLaeuft(mitHeartbeat(new Date(JETZT.getTime() + 60_000).toISOString()), JETZT)).toBe(false)
    expect(await leseUpdaterLaeuft(join(ordner, 'gibt-es-nicht'), JETZT)).toBe(false)
  })
})

describe('Rechnername und Betriebssystem der Box', () => {
  it('im Container: nur, was der Installer eingetragen hat — nie die Container-ID oder „linux" des Containers', () => {
    expect(ermittleBoxIdentitaet('KASSA-PC', 'windows', true)).toEqual({ hostname: 'KASSA-PC', os: 'windows' })
    expect(ermittleBoxIdentitaet(undefined, undefined, true)).toEqual({ hostname: null, os: null })
    expect(ermittleBoxIdentitaet('', '', true)).toEqual({ hostname: null, os: null })
    expect(ermittleBoxIdentitaet('  PC-7  ', ' Linux ', true)).toEqual({ hostname: 'PC-7', os: 'linux' })
    expect(ermittleBoxIdentitaet('PC', 'macos', true)).toEqual({ hostname: 'PC', os: null })      // unbekannter Wert → unbekannt
    expect(ermittleBoxIdentitaet(undefined, 'andere', true).os).toBe('andere')
  })

  it('direkt auf dem Rechner: die Werte des Prozesses; Angaben aus der Umgebung gehen vor', () => {
    const direkt = ermittleBoxIdentitaet(undefined, undefined, false)
    expect(direkt.hostname).toBeTruthy()
    expect(['windows', 'linux', 'andere']).toContain(direkt.os)
    expect(ermittleBoxIdentitaet('MEIN-PC', 'linux', false)).toEqual({ hostname: 'MEIN-PC', os: 'linux' })
  })
})

describe('plattenmessungVerlaesslich — stimmt „frei" im Container?', () => {
  it('Docker Desktop (WSL2/linuxkit): nein — statfs sieht nur die virtuelle Platte der VM', () => {
    expect(plattenmessungVerlaesslich(null, '5.15.153.1-microsoft-standard-WSL2', true)).toBe(false)
    expect(plattenmessungVerlaesslich(null, '6.6.26-linuxkit', true)).toBe(false)
    expect(plattenmessungVerlaesslich('linux', '5.15.153.1-microsoft-standard-WSL2', true)).toBe(false)
  })
  it('Installer meldet Windows oder macOS: nein', () => {
    expect(plattenmessungVerlaesslich('windows', '6.1.0-13-amd64', true)).toBe(false)
    expect(plattenmessungVerlaesslich('andere', '6.1.0-13-amd64', true)).toBe(false)
  })
  it('Linux-Wirt (Mini-PC, Raspberry Pi): ja', () => {
    expect(plattenmessungVerlaesslich('linux', '6.1.0-13-amd64', true)).toBe(true)
    expect(plattenmessungVerlaesslich(null, '6.6.31+rpt-rpi-2712', true)).toBe(true)
  })
  it('ohne Container misst statfs die echte Platte: ja', () => {
    expect(plattenmessungVerlaesslich('windows', 'egal', false)).toBe(true)
  })
})

describe('mitZeitlimit', () => {
  it('liefert das Ergebnis oder den Fehler des Originals', async () => {
    expect(await mitZeitlimit(Promise.resolve(42), 1000)).toBe(42)
    await expect(mitZeitlimit(Promise.reject(new Error('kaputt')), 1000)).rejects.toThrow('kaputt')
  })
  it('bricht nach dem Limit ab; ein späteres Scheitern des Originals bleibt unbemerkt (kein unhandled rejection)', async () => {
    const original = new Promise<number>((_ok, nein) => setTimeout(() => nein(new Error('zu spät')), 80))
    await expect(mitZeitlimit(original, 20)).rejects.toThrow('Zeitüberschreitung')
    await new Promise((r) => setTimeout(r, 150))
  })
})

describe('sammleRohdaten', () => {
  /** Ersatz für die Datenbank: nur `execute` (SELECT 1) antwortet; jede Abfrage über `select` scheitert */
  const dbNurPing = { execute: async () => [{ '?column?': 1 }] } as unknown as Db
  const dbTot = { execute: async () => { throw new Error('connection refused') } } as unknown as Db

  const basis = (z: Partial<QuellenOptionen> = {}): QuellenOptionen => ({
    db: dbNurPing, version: '0.8.54', dbBackupDir: ordner, dbBackupMaxStunden: 26, depBackupMaxStunden: 26,
    backupStatusDir: join(ordner, 'backup-status'), updateControlDir: join(ordner, 'control'),
    fernwartungStatusDir: join(ordner, 'control'),
    statfsFn: platte(500, 250),
    jetzt: () => JETZT, imContainer: false, kernelRelease: '6.1.0-13-amd64',
    ...z,
  })

  it('Datenbank tot: db.ok false — alles an der Datenbank fehlt, Dateien und Umgebung liefern trotzdem', async () => {
    writeFileSync(join(ordner, 'backup-status', 'last-success'), epoch(new Date(JETZT.getTime() - 2 * 3_600_000)))
    writeFileSync(join(ordner, 'control', 'heartbeat'), new Date(JETZT.getTime() - 5_000).toISOString())
    writeFileSync(join(ordner, 'control', 'fernwartung-status.json'), JSON.stringify({ anbieter: 'teamviewer', id: '123456789' }))
    const roh = await sammleRohdaten(basis({ db: dbTot, holeVerfuegbareVersion: () => '0.9.0' }))
    expect(roh.db).toEqual({ ok: false, latenzMs: null })
    expect(roh.kassen).toBeNull()
    expect(roh.mandantenAnzahl).toBeNull()
    expect(roh.drucker).toBeNull()
    expect(roh.bonierfehler).toBeNull()
    expect(roh.sicherungen.db).toBeNull()
    expect(roh.sicherungen.dep).toBeNull()
    expect(roh.sicherungen.offsite).toMatchObject({ aktiv: true })       // Datei, nicht Datenbank
    expect(roh.update).toEqual({ verfuegbareVersion: '0.9.0', updaterLaeuft: true })
    expect(roh.fernwartung).toEqual({ anbieter: 'teamviewer', id: '123456789' })
    expect(roh.speicher).toMatchObject({ plattenFreiProzent: 50, plattenZustand: 'ok' })
    expect(roh.speicher.ramFreiMb).toBeGreaterThan(0)
    expect(roh.box.version).toBe('0.8.54')
    expect(roh.jetzt).toEqual(JETZT)
  })

  it('Datenbank antwortet, aber eine Abfrage scheitert: nur diese Quelle ist unbekannt, die Datenbank gilt als erreichbar', async () => {
    const roh = await sammleRohdaten(basis())
    expect(roh.db.ok).toBe(true)
    expect(roh.db.latenzMs).toBeGreaterThanOrEqual(0)
    expect(roh.kassen).toBeNull()                       // select() gibt es im Ersatz nicht → Quelle unbekannt
    expect(roh.sicherungen.db).toBeNull()
    expect(roh.sicherungen.offsite).toBeNull()          // keine Statusdatei
  })

  it('hängende Datenbank: Zeitlimit statt Warten — die Meldung kommt mit db.ok false', async () => {
    vi.useFakeTimers()
    const haengt = { execute: () => new Promise(() => { /* antwortet nie */ }) } as unknown as Db
    const ergebnis = sammleRohdaten(basis({ db: haengt }))
    await vi.advanceTimersByTimeAsync(DB_ZEITLIMIT_MS + 50)
    const roh = await ergebnis
    expect(roh.db).toEqual({ ok: false, latenzMs: null })
    expect(roh.kassen).toBeNull()
  })

  it('Plattenplatz im Docker-Desktop-Container: nicht gemeldet (würde die virtuelle Platte messen)', async () => {
    const wsl = await sammleRohdaten(basis({ imContainer: true, kernelRelease: '5.15.153.1-microsoft-standard-WSL2' }))
    expect(wsl.speicher.plattenFreiProzent).toBeNull()
    expect(wsl.speicher.plattenZustand).toBeNull()
    const win = await sammleRohdaten(basis({ imContainer: true, os: 'windows' }))
    expect(win.speicher.plattenFreiProzent).toBeNull()
    const linuxWirt = await sammleRohdaten(basis({ imContainer: true, os: 'linux' }))
    expect(linuxWirt.speicher.plattenFreiProzent).toBe(50)
  })

  it('Plattenzustand: knapp und kritisch kommen aus derselben Messung wie /api/monitoring/status', async () => {
    const knapp = await sammleRohdaten(basis({ statfsFn: platte(100, 8) }))            // 8 %
    expect(knapp.speicher).toMatchObject({ plattenFreiProzent: 8, plattenZustand: 'knapp' })
    const kritisch = await sammleRohdaten(basis({ statfsFn: platte(100, 2) }))         // 2 %
    expect(kritisch.speicher).toMatchObject({ plattenFreiProzent: 2, plattenZustand: 'kritisch' })
  })

  it('Messung scheitert: Plattenplatz unbekannt, Arbeitsspeicher trotzdem', async () => {
    const roh = await sammleRohdaten(basis({ statfsFn: async () => { throw new Error('EIO') } }))
    expect(roh.speicher.plattenFreiProzent).toBeNull()
    expect(roh.speicher.ramFreiMb).not.toBeNull()
  })

  it('Rechnername/Betriebssystem im Container aus der Umgebung des Installers; ohne Angabe fehlen sie', async () => {
    const mit = await sammleRohdaten(basis({ imContainer: true, hostname: 'KASSA-PC', os: 'windows' }))
    expect(mit.box).toMatchObject({ hostname: 'KASSA-PC', os: 'windows' })
    const ohne = await sammleRohdaten(basis({ imContainer: true }))
    expect(ohne.box).toMatchObject({ hostname: null, os: null })
    expect(ohne.box.laufzeitSekunden).toBeGreaterThan(0)
  })

  it('verfügbare Version: ohne Angabe unbekannt; wirft die Abfrage, bleibt sie unbekannt', async () => {
    expect((await sammleRohdaten(basis())).update.verfuegbareVersion).toBeNull()
    expect((await sammleRohdaten(basis({ holeVerfuegbareVersion: () => { throw new Error('x') } }))).update.verfuegbareVersion).toBeNull()
  })

  it('Updater: ohne Heartbeat „läuft nicht" (false), nicht „unbekannt"', async () => {
    expect((await sammleRohdaten(basis())).update.updaterLaeuft).toBe(false)
  })

  it('Fernwartung: nicht eingerichtet oder kaputte Datei → null', async () => {
    expect((await sammleRohdaten(basis())).fernwartung).toBeNull()
    writeFileSync(join(ordner, 'control', 'fernwartung-status.json'), '{ kaputt')
    expect((await sammleRohdaten(basis())).fernwartung).toBeNull()
  })
})
