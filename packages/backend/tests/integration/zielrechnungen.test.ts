/**
 * Integrationstest: Zielrechnungen (Angebot → Lieferschein → Rechnung) gegen echtes PostgreSQL.
 *
 *  - jede Rechnung mit Kunde legt genau einen offenen Posten an, der Storno entfernt ihn
 *  - Umsatzbericht und BMD-Export kennen Rechnung und Storno, der Kassenumsatz bleibt davon unberührt
 *  - Zahlungsziel und Hinweis kommen vom Kunden und sind auf der Rechnung eingefroren
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'
import { sammelrechnungen } from '../../src/db/schema.js'

const EMAIL = 'admin@zielrechnung.at'
const PASSWORT = 'zielrechnung-passwort-123'

const foClient = {
  kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
  startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'ITEST-PW' }),
  kasseAusserBetriebNehmen: vi.fn(),
} as unknown as FinanzOnlineClient

interface Posten { betragCent: number; status: string; sammelrechnungNummer?: number; kundeId: string }
interface Rechnung { id: string; nummer: number; zahlungszielTage?: number; rechnungshinweis?: string }

describe('Zielrechnungen (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let token: string
  let kasseId: string

  const ruf = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
    srv.fastify.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) })

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: foClient })
    const setup = await srv.fastify.inject({
      method: 'POST', url: '/api/setup',
      payload: {
        firmenname: 'Zielrechnung Test GmbH', uid: 'ATU99999917', kassenId: 'ZIEL-001',
        finanzOnline: { teilnehmerId: 'TID', benutzerkennung: 'BID', pin: 'PIN' },
        umgebung: 'test', admin: { name: 'Admin', email: EMAIL, passwort: PASSWORT },
      },
    })
    if (setup.statusCode !== 201) throw new Error(`Setup (${setup.statusCode}): ${setup.body}`)
    const login = (await srv.fastify.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, passwort: PASSWORT },
    })).json()
    token   = login.token
    kasseId = login.kassen[0].id
  })

  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  async function kunde(firma: string, extra: object = {}): Promise<string> {
    const res = await ruf('POST', '/api/kunden', { firma, ...extra })
    expect(res.statusCode, res.body).toBe(201)
    return res.json().id
  }

  async function rechnung(kundeId: string | undefined, positionen: object[]): Promise<Rechnung> {
    const angebot = await ruf('POST', '/api/angebote', { kasseId, positionen, ...(kundeId ? { kundeId } : {}) })
    expect(angebot.statusCode, angebot.body).toBe(201)
    const ls = await ruf('POST', '/api/lieferscheine', { angebotId: angebot.json().id })
    expect(ls.statusCode, ls.body).toBe(201)
    const sr = await ruf('POST', '/api/sammelrechnungen', { lieferscheinIds: [ls.json().id] })
    expect(sr.statusCode, sr.body).toBe(201)
    return sr.json()
  }

  const postenVon = async (kundeId: string): Promise<Posten[]> =>
    (await ruf('GET', `/api/offene-posten?kundeId=${kundeId}`)).json()

  /** Rechnungsdatum bzw. Stornotag fest auf einen vergangenen Tag legen */
  const datiere = (id: string, werte: { datum?: Date; storniertAm?: Date }) =>
    idb.db.update(sammelrechnungen).set(werte).where(eq(sammelrechnungen.id, id))

  const bericht = async (von: string, bis: string, zusatz = '') => {
    const res = await ruf('GET', `/api/berichte/umsatz?von=${von}&bis=${bis}&gruppierung=tag${zusatz}`)
    expect(res.statusCode, res.body).toBe(200)
    return res.json()
  }

  const bmd = async (von: string, bis: string, zusatz = '&rechnungen=true') => {
    const res = await ruf('GET', `/api/export/bmd?kasseId=${kasseId}&vonDatum=${von}&bisDatum=${bis}${zusatz}`)
    expect(res.statusCode, res.body).toBe(200)
    return res.body.split('\r\n').slice(1).filter(Boolean).map(z => z.split(';'))
  }

  it('legt je Rechnung genau einen offenen Posten an; der Storno entfernt ihn', async () => {
    const k  = await kunde('Posten GmbH')
    const sr = await rechnung(k, [{ bezeichnung: 'Service', menge: 1.5, einzelpreisBreutto: 12000, mwstSatz: 'normal' }])

    const posten = await postenVon(k)
    expect(posten).toHaveLength(1)
    expect(posten[0]).toMatchObject({ betragCent: 18000, status: 'offen', sammelrechnungNummer: sr.nummer })

    expect((await ruf('POST', `/api/sammelrechnungen/${sr.id}/stornieren`, {})).statusCode).toBe(200)
    expect(await postenVon(k)).toHaveLength(0)
  })

  it('Rechnung ohne Kunden geht weiterhin, ohne offenen Posten', async () => {
    const vorher = (await ruf('GET', '/api/offene-posten')).json().length
    await rechnung(undefined, [{ bezeichnung: 'Laufkunde', menge: 1, einzelpreisBreutto: 500, mwstSatz: 'normal' }])
    expect((await ruf('GET', '/api/offene-posten')).json()).toHaveLength(vorher)
  })

  it('Bericht und BMD: Rechnung im Dezember, Storno im Jänner negativ, Kassenumsatz unberührt', async () => {
    const k  = await kunde('=Müller; "Bau" GmbH')
    const sr = await rechnung(k, [
      { bezeichnung: 'Gerät',  menge: 1, einzelpreisBreutto: 12000, mwstSatz: 'normal' },
      { bezeichnung: 'Bücher', menge: 1, einzelpreisBreutto: 1100,  mwstSatz: 'ermaessigt1' },
    ])
    expect((await ruf('POST', `/api/sammelrechnungen/${sr.id}/stornieren`, {})).statusCode).toBe(200)
    // 31.12. um 23:30 Wien = 22:30 UTC; 1.1. um 00:30 Wien = noch 31.12. in UTC
    await datiere(sr.id, { datum: new Date('2024-12-31T22:30:00Z'), storniertAm: new Date('2024-12-31T23:30:00Z') })

    const dez = await bericht('2024-12-01', '2024-12-31')
    expect(dez.gesamt.umsatzCent).toBe(0)
    expect(dez.rechnungen).toMatchObject({ bruttoCent: 13100, nettoCent: 11000, ustCent: 2100 })
    expect(dez.rechnungen.buchungen).toHaveLength(1)
    const jan = await bericht('2025-01-01', '2025-01-31')
    expect(jan.rechnungen).toMatchObject({ bruttoCent: -13100, nettoCent: -11000, ustCent: -2100 })
    const beide = await bericht('2024-12-01', '2025-01-31')
    expect(beide.rechnungen).toMatchObject({ bruttoCent: 0, mwst: [] })
    expect(beide.rechnungen.buchungen).toHaveLength(2)

    const nummer = `SR-${String(sr.nummer).padStart(4, '0')}`
    expect(await bmd('2024-12-01', '2024-12-31')).toEqual([
      ['31.12.2024', nummer, `Rechnung ${nummer} Müller Bau GmbH`, '120,00', '022', '100,00', '20,00', '4000', '2001'],
      ['31.12.2024', nummer, `Rechnung ${nummer} Müller Bau GmbH`, '11,00',  '011', '10,00',  '1,00',  '4010', '2001'],
    ])
    const storno = await bmd('2025-01-01', '2025-01-31')
    expect(storno.map(z => [z[0], z[3]])).toEqual([['01.01.2025', '-120,00'], ['01.01.2025', '-11,00']])
    // Ohne den Schalter bleibt der Export, wie er war
    expect(await bmd('2024-12-01', '2025-01-31', '')).toEqual([])
  })

  it('mit Uhrzeit-Filter liefert der Bericht keine Rechnungen', async () => {
    expect((await bericht('2024-12-01', '2025-01-31', '&zeitVon=10:00&zeitBis=12:00')).rechnungen).toBeUndefined()
  })

  it('jede Rechnung zählt nur bei einer Kasse', async () => {
    const zweite = await ruf('POST', '/api/kassen', { kassenId: 'ZIEL-002', umgebung: 'test' })
    expect(zweite.statusCode, zweite.body).toBe(201)
    const kassen = (await ruf('GET', '/api/kassen')).json() as Array<{ id: string; kassenId: string }>
    const id2 = kassen.find(x => x.kassenId === 'ZIEL-002')!.id
    expect((await bericht('2024-12-01', '2025-01-31', `&kasseIds=${id2}`)).rechnungen.buchungen).toEqual([])
    expect((await bericht('2024-12-01', '2025-01-31', `&kasseIds=${kasseId}`)).rechnungen.buchungen).toHaveLength(2)
  })

  it('Zahlungsziel und Hinweis des Kunden stehen eingefroren auf der Rechnung', async () => {
    const k = await kunde('EU Kunde GmbH', { land: 'DE', zahlungszielTage: 30, rechnungshinweis: 'Übergang der Steuerschuld' })
    const sr = await rechnung(k, [{ bezeichnung: 'Leistung', menge: 1, einzelpreisBreutto: 10000, mwstSatz: 'null' }])
    expect(sr).toMatchObject({ zahlungszielTage: 30, rechnungshinweis: 'Übergang der Steuerschuld' })

    expect((await ruf('PUT', `/api/kunden/${k}`, { zahlungszielTage: null, rechnungshinweis: null })).statusCode).toBe(200)
    expect((await ruf('GET', `/api/sammelrechnungen/${sr.id}`)).json())
      .toMatchObject({ zahlungszielTage: 30, rechnungshinweis: 'Übergang der Steuerschuld' })

    // Ohne eigenes Ziel gilt die Vorgabe des Betriebs (14 Tage), kein Hinweis
    const neu = await rechnung(k, [{ bezeichnung: 'Leistung', menge: 1, einzelpreisBreutto: 10000, mwstSatz: 'null' }])
    expect(neu.zahlungszielTage).toBe(14)
    expect(neu.rechnungshinweis).toBeUndefined()
  })
})
