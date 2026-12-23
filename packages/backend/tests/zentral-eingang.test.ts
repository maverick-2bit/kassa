/**
 * Wächter für den Eingang des Zentralservers (ops/zentral/eingang/Caddyfile).
 *
 * Dort steht die Kassa offen im Internet. Jede Route OHNE Anmeldung muss deshalb bewusst eingeordnet sein: entweder
 * gesperrt am Eingang oder hier als erlaubt begründet. Kommt eine neue öffentliche Route dazu, wird dieser Test rot.
 * (Das Verhalten mit echtem Caddy prüft ops/zentral/eingang/test.sh.)
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { OEFFENTLICHE_ROUTEN } from '../src/auth/route-rechte.js'

const WURZEL = fileURLToPath(new URL('../../../', import.meta.url))
const lies = (pfad: string) => readFileSync(join(WURZEL, pfad), 'utf8').replace(/\r\n/g, '\n')
const CADDY   = lies('ops/zentral/eingang/Caddyfile')
const COMPOSE = lies('ops/zentral/docker-compose.yml')

/** Öffentlich und am Zentralserver gebraucht */
const ERLAUBT = [
  'POST /api/auth/login',                  // Anmeldung: Limit je IP, Sperre je E-Mail, Gerätefreigabe
  'POST /api/auth/pin-login',              // nur freigegebene Geräte, PIN-Bremse
  'GET /api/auth/pin-info',                // Ziffernzahl der PINs
  'POST /api/auth/passwort-vergessen',     // Link per Mail: Limit je IP und je E-Mail, immer dieselbe Antwort
  'POST /api/auth/passwort-neu',           // nur mit dem Einmal-Link aus der Mail (kurz gültig)
  'POST /api/geraete/einloesen',           // Einrichtungs-Code, Limit je IP und insgesamt
  // Geräte-Schlüssel statt Code: nur mit gültiger Unterschrift eines gesicherten, nicht gesperrten Geräts, Limit je IP
  'POST /api/geraete/schluessel/ausweisen-optionen',
  'POST /api/geraete/schluessel/ausweisen',
  'GET /api/health',                       // Version, Update-Hinweis der Apps
  'GET /api/kassen/auswahl',               // Kassenwahl am neuen Handy (Mandanten-ID aus dem QR-Code)
  'GET /api/setup/status',                 // nur ja/nein
  'GET /api/kds/events',                   // Token im Query, Gerätefreigabe
  'GET /sse/events',                       // Token im Query, Gerätefreigabe
  'GET /api/oeffentlich/beleg/:belegId',   // Beleg des Gasts (nicht erratbare ID)
  'POST /api/zeiterfassung/stempeln',      // nur freigegebene Geräte, PIN-Bremse
  'POST /api/kds/einrichtungscode/einloesen',
]
/** Eigene Sperre im Caddyfile (kunde.sh einrichtung … auf/zu) */
const EINRICHTUNG = ['POST /api/setup', 'POST /api/setup/signaturkarte']

const muster = /@gesperrt path (.+)/.exec(CADDY)![1]!.trim().split(/\s+/)
const trifft = (pfad: string) => muster.some(m => (m.endsWith('/*') ? pfad.startsWith(m.slice(0, -1)) : pfad === m))
const oeffentlich = OEFFENTLICHE_ROUTEN.flatMap(([, routen]) => routen)

describe('Eingang des Zentralservers', () => {
  it('jede öffentliche Route ist gesperrt oder ausdrücklich erlaubt', () => {
    const offen = oeffentlich.filter(r => !trifft(r.split(' ')[1]!) && !ERLAUBT.includes(r) && !EINRICHTUNG.includes(r))
    expect(offen).toEqual([])
  })

  it('die Liste der erlaubten Routen ist aktuell und sperrt sich nicht selbst aus', () => {
    expect([...ERLAUBT, ...EINRICHTUNG].filter(r => !oeffentlich.includes(r))).toEqual([])
    expect(ERLAUBT.filter(r => trifft(r.split(' ')[1]!))).toEqual([])
  })

  it('der Kunden-Stack veröffentlicht keinen Port, hat keinen Docker-Socket und verlangt die Gerätefreigabe', () => {
    const zeilen = COMPOSE.split('\n').filter(z => !z.trim().startsWith('#')).join('\n')
    expect(zeilen).not.toMatch(/^\s+ports:/m)
    expect(zeilen).not.toContain('docker.sock')
    expect(zeilen).not.toContain('container_name')
    expect(zeilen).toContain('GERAETE_FREIGABE:  "true"')
  })

  it('jede Variable der Compose-Datei hat eine Vorgabe oder steht in der Vorlage', () => {
    const vorlage = lies('ops/zentral/kunde.env.vorlage')
    const namen = [...new Set([...COMPOSE.matchAll(/\$\{([A-Z0-9_]+)(:-[^}]*)?/g)].filter(m => m[2] === undefined).map(m => m[1]!))]
    expect(namen.length).toBeGreaterThan(0)
    expect(namen.filter(n => !new RegExp(`^${n}=`, 'm').test(vorlage))).toEqual([])
  })

  it('Kundendaten kommen weder ins Repo noch in den Build-Kontext', () => {
    expect(lies('.gitignore')).toContain('ops/zentral/kunden/')
    expect(existsSync(join(WURZEL, '.dockerignore'))).toBe(true)
    expect(lies('.dockerignore')).toContain('ops/zentral/kunden')
  })
})
