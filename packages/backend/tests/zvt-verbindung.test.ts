/**
 * ZVT: Merker für den letzten Verbindungsversuch zum Kartenterminal (je Kasse).
 *
 * Er speist die Status-Meldung an den Leitstand („Zahlterminal nicht erreichbar") und wird
 * AUSSCHLIESSLICH von echten Zahlungen gefüttert — es gibt keine Sondierung, das Terminal
 * bekommt nie eine Verbindung, die nicht für eine Zahlung gedacht ist.
 */

import net, { type AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../src/db/client.js'
import {
  _resetZvtVerbindungen,
  abbrechen,
  getJob,
  holeZvtVerbindung,
  starteZahlung,
} from '../src/services/zvt/zvt.service.js'

const KASSE = 'a2000000-0000-0000-0000-000000000001'
const MANDANT = '10000000-0000-0000-0000-000000000001'

const dbMit = (kasse: Record<string, unknown>) => ({
  select: () => ({ from: () => ({ where: () => ({ limit: async () => [kasse] }) }) }),
}) as unknown as Db

const kasse = (z: Record<string, unknown> = {}) => ({
  id: KASSE, mandantId: MANDANT, zvtIp: '127.0.0.1', zvtPort: 20007, zvtPasswort: null, zvtAktiv: true, ...z,
})

async function warteAuf(bedingung: () => boolean, ms = 4000) {
  const bis = Date.now() + ms
  while (!bedingung() && Date.now() < bis) await new Promise((r) => setTimeout(r, 15))
}

let terminals: net.Server[] = []
async function terminal(verhalten: (s: net.Socket) => void): Promise<number> {
  const server = net.createServer(verhalten)
  terminals.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return (server.address() as AddressInfo).port
}

beforeEach(() => { _resetZvtVerbindungen() })
afterEach(async () => {
  for (const t of terminals) await new Promise<void>((r) => t.close(() => r()))
  terminals = []
})

describe('holeZvtVerbindung', () => {
  it('vor der ersten Zahlung: keine Angabe', () => {
    expect(holeZvtVerbindung(KASSE)).toBeNull()
  })

  it('Terminal antwortet auf die Verbindung: erreichbar (mit Zeitpunkt)', async () => {
    const port = await terminal((s) => { s.on('data', () => undefined); s.on('error', () => undefined) })
    const vorher = Date.now()
    const { jobId } = await starteZahlung({ kasseId: KASSE, betragCent: 1250 }, MANDANT, { db: dbMit(kasse({ zvtPort: port })) })
    await warteAuf(() => holeZvtVerbindung(KASSE) !== null)
    const v = holeZvtVerbindung(KASSE)!
    expect(v.ok).toBe(true)
    expect(v.am.getTime()).toBeGreaterThanOrEqual(vorher - 5)
    abbrechen(jobId)
  })

  it('Verbindung abgelehnt (Port zu): NICHT erreichbar', async () => {
    // freien Port ermitteln und schließen → dort lauscht niemand
    const probe = net.createServer()
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
    const port = (probe.address() as AddressInfo).port
    await new Promise<void>((r) => probe.close(() => r()))

    const { jobId } = await starteZahlung({ kasseId: KASSE, betragCent: 100 }, MANDANT, { db: dbMit(kasse({ zvtPort: port })) })
    await warteAuf(() => getJob(jobId)?.status === 'fehler')
    expect(getJob(jobId)?.status).toBe('fehler')
    expect(holeZvtVerbindung(KASSE)).toMatchObject({ ok: false })
  })

  it('ein späterer Erfolg überschreibt den Fehlschlag (und umgekehrt) — es zählt der LETZTE Versuch', async () => {
    const probe = net.createServer()
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
    const zuPort = (probe.address() as AddressInfo).port
    await new Promise<void>((r) => probe.close(() => r()))
    const offenPort = await terminal((s) => { s.on('data', () => undefined); s.on('error', () => undefined) })

    const j1 = await starteZahlung({ kasseId: KASSE, betragCent: 100 }, MANDANT, { db: dbMit(kasse({ zvtPort: zuPort })) })
    await warteAuf(() => getJob(j1.jobId)?.status === 'fehler')
    expect(holeZvtVerbindung(KASSE)?.ok).toBe(false)

    const j2 = await starteZahlung({ kasseId: KASSE, betragCent: 100 }, MANDANT, { db: dbMit(kasse({ zvtPort: offenPort })) })
    await warteAuf(() => holeZvtVerbindung(KASSE)?.ok === true)
    expect(holeZvtVerbindung(KASSE)?.ok).toBe(true)
    abbrechen(j2.jobId)
  })

  it('bricht das Terminal NACH dem Verbinden ab, bleibt „erreichbar" stehen (es war ja erreichbar)', async () => {
    const port = await terminal((s) => { s.on('error', () => undefined); s.destroy() })
    const { jobId } = await starteZahlung({ kasseId: KASSE, betragCent: 100 }, MANDANT, { db: dbMit(kasse({ zvtPort: port })) })
    await warteAuf(() => getJob(jobId)?.status === 'fehler')
    expect(getJob(jobId)?.status).toBe('fehler')
    expect(holeZvtVerbindung(KASSE)?.ok).toBe(true)
  })

  it('Stub-Terminal (Entwicklung) und deaktiviertes Terminal hinterlassen nichts', async () => {
    const { jobId } = await starteZahlung({ kasseId: KASSE, betragCent: 100 }, MANDANT, { db: dbMit(kasse({ zvtIp: 'stub' })) })
    abbrechen(jobId)
    expect(holeZvtVerbindung(KASSE)).toBeNull()
    await expect(starteZahlung({ kasseId: KASSE, betragCent: 100 }, MANDANT, { db: dbMit(kasse({ zvtAktiv: false })) })).rejects.toThrow()
    expect(holeZvtVerbindung(KASSE)).toBeNull()
  })

  it('der Merker gilt je Kasse', async () => {
    const port = await terminal((s) => { s.on('data', () => undefined); s.on('error', () => undefined) })
    const { jobId } = await starteZahlung({ kasseId: KASSE, betragCent: 100 }, MANDANT, { db: dbMit(kasse({ zvtPort: port })) })
    await warteAuf(() => holeZvtVerbindung(KASSE) !== null)
    expect(holeZvtVerbindung('a2000000-0000-0000-0000-0000000000ff')).toBeNull()
    abbrechen(jobId)
  })
})
