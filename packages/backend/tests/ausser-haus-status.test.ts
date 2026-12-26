import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PortalAusserHausSchema } from '@kassa/shared'
import { holeAusserHausStatus } from '../src/services/monitoring.service.js'

const JETZT = new Date('2026-12-26T12:00:00.000Z')
const vorStunden = (h: number) => String(Math.floor(JETZT.getTime() / 1000 - h * 3600))

describe('Sicherung außer Haus — Stand aus den Markern des Dienstes „backup"', () => {
  let dir: string
  const marker = (name: string, inhalt: string) => writeFile(join(dir, name), `${inhalt}\n`)
  const status = () => holeAusserHausStatus(dir, 26, JETZT)

  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'ausser-haus-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('ohne Verzeichnis keine Aussage (statt „aus" zu behaupten)', async () => {
    expect(await holeAusserHausStatus('', 26, JETZT)).toBeNull()
    expect(await holeAusserHausStatus(join(dir, 'gibt-es-nicht'), 26, JETZT)).toBeNull()
  })

  it('aus, noch nie gelungen, in Ordnung, veraltet', async () => {
    expect((await status())!.zustand).toBe('fehlt')
    await marker('last-success', vorStunden(3))
    await marker('konfig-success', vorStunden(3))
    const gut = await status()
    expect(PortalAusserHausSchema.safeParse(gut).success).toBe(true)
    expect(gut).toMatchObject({ zustand: 'ok', alterStunden: 3, schluesselDabei: true, letztePruefung: null, pruefungFehlgeschlagen: false })
    await marker('last-success', vorStunden(27))
    expect((await status())!.zustand).toBe('veraltet')
    await marker('disabled', '')
    expect((await status())!.zustand).toBe('aus')
  })

  it('die Schlüssel zählen nur, wenn sie mit den Daten Schritt halten', async () => {
    await marker('last-success', vorStunden(1))
    expect((await status())!.schluesselDabei).toBe(false)
    await marker('konfig-success', vorStunden(100))
    expect((await status())!.schluesselDabei).toBe(false)
    await marker('konfig-success', vorStunden(25))
    expect((await status())!.schluesselDabei).toBe(true)
  })

  it('Prüfung: bestanden und gescheitert', async () => {
    await marker('last-success', vorStunden(1))
    await marker('last-check', vorStunden(48))
    expect(await status()).toMatchObject({ letztePruefung: '2026-12-24T12:00:00.000Z', pruefungFehlgeschlagen: false })
    await marker('check-failed', vorStunden(1))
    expect((await status())!.pruefungFehlgeschlagen).toBe(true)
  })

  it('ein halb geschriebener oder kaputter Marker wirft nicht', async () => {
    await marker('last-success', '')
    expect((await status())!.zustand).toBe('fehlt')
    await marker('last-success', 'abc')
    expect((await status())!.zustand).toBe('fehlt')
  })
})
