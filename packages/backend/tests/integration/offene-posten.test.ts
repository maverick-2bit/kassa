/**
 * Integrationstest: Kunden + Offene Posten (Kredit/Anschreiben) gegen echtes
 * PostgreSQL.
 *
 * Geld-kritisch. Prüft: Kunde anlegen, offenen Posten erfassen (Saldo),
 * Teil-/Voll-Zahlung + Status, keine Über-/Doppelzahlung, Statistik,
 * Beleg↔Kunde-Verknüpfung.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { OffenerPostenResponse } from '@kassa/shared'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const ADMIN_EMAIL    = 'admin@offeneposten.at'
const ADMIN_PASSWORT = 'offeneposten-passwort-123'

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'ITEST-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}

const setupInput = {
  firmenname: 'Offene-Posten GmbH',
  uid:        'ATU99999912',
  kassenId:   'OP-001',
  finanzOnline: { teilnehmerId: 'TID-OP', benutzerkennung: 'BID-OP', pin: 'PIN-OP' },
  umgebung: 'test',
  admin: { name: 'OP Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
}

describe('Kunde + Offene Posten (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let token: string
  let kasseId: string
  let kundeId = ''

  const auth = () => ({ authorization: `Bearer ${token}` })

  async function neuerKunde(nachname: string): Promise<string> {
    const r = await srv.fastify.inject({
      method: 'POST', url: '/api/kunden', headers: auth(),
      payload: { nachname, ort: 'Wien' },
    })
    if (r.statusCode !== 201) throw new Error(`Kunde (${r.statusCode}): ${r.body}`)
    return r.json().id
  }

  async function neuerPosten(betragCent: number, kunde = kundeId): Promise<OffenerPostenResponse> {
    const r = await srv.fastify.inject({
      method: 'POST', url: '/api/offene-posten', headers: auth(),
      payload: { kundeId: kunde, betragCent },
    })
    if (r.statusCode !== 201) throw new Error(`Offener Posten (${r.statusCode}): ${r.body}`)
    return r.json() as OffenerPostenResponse
  }

  const zahlung = (id: string, zahlungCent: number) =>
    srv.fastify.inject({
      method: 'POST', url: `/api/offene-posten/${id}/zahlung`, headers: auth(),
      payload: { zahlungCent },
    })

  const statistik = async () =>
    (await srv.fastify.inject({ method: 'GET', url: '/api/offene-posten/statistik', headers: auth() }))
      .json() as { anzahl: number; gesamtRestCent: number }

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: mockFoClient() })
    const setupRes = await srv.fastify.inject({ method: 'POST', url: '/api/setup', payload: setupInput })
    if (setupRes.statusCode !== 201) throw new Error(`Setup (${setupRes.statusCode}): ${setupRes.body}`)
    const loginRes = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
    })
    const login = loginRes.json()
    token   = login.token
    kasseId = login.kassen[0].id
    kundeId = await neuerKunde('Mustermann')
  })

  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  it('verweigert offene Posten ohne Token (401)', async () => {
    const res = await srv.fastify.inject({ method: 'GET', url: '/api/offene-posten' })
    expect(res.statusCode).toBe(401)
  })

  it('legt einen offenen Posten für einen Kunden an', async () => {
    const op = await neuerPosten(5000)
    expect(op.status).toBe('offen')
    expect(op.betragCent).toBe(5000)
    expect(op.bezahltCent).toBe(0)
    expect(op.restCent).toBe(5000)
    expect(op.kundeId).toBe(kundeId)
  })

  it('verbucht Teil- und Restzahlung mit korrektem Status', async () => {
    const op = await neuerPosten(5000)

    const teil = await zahlung(op.id, 2000)
    expect(teil.statusCode).toBe(200)
    const nachTeil = teil.json() as OffenerPostenResponse
    expect(nachTeil.bezahltCent).toBe(2000)
    expect(nachTeil.restCent).toBe(3000)
    expect(nachTeil.status).toBe('teilbezahlt')

    const rest = await zahlung(op.id, 3000)
    const nachVoll = rest.json() as OffenerPostenResponse
    expect(nachVoll.restCent).toBe(0)
    expect(nachVoll.status).toBe('bezahlt')

    // weitere Zahlung auf bezahlten Posten -> 400
    expect((await zahlung(op.id, 100)).statusCode).toBe(400)
  })

  it('weist Überzahlung ab und lässt den Posten unverändert (400)', async () => {
    const op = await neuerPosten(1000)
    const res = await zahlung(op.id, 1500)
    expect(res.statusCode).toBe(400)
    const unveraendert = await srv.fastify.inject({
      method: 'GET', url: `/api/offene-posten/${op.id}`, headers: auth(),
    })
    expect((unveraendert.json() as OffenerPostenResponse).restCent).toBe(1000)
  })

  it('Statistik zählt nur nicht-bezahlte Posten und summiert den Restbetrag', async () => {
    const vorher = await statistik()
    await neuerPosten(4444)   // bleibt offen
    const nachher = await statistik()
    expect(nachher.anzahl).toBe(vorher.anzahl + 1)
    expect(nachher.gesamtRestCent).toBe(vorher.gesamtRestCent + 4444)
  })

  it('verknüpft eine Barzahlung mit einem Kunden (Kundenbelege)', async () => {
    const kunde2 = await neuerKunde('Beleg-Kunde')
    const beleg = await srv.fastify.inject({
      method: 'POST', url: '/api/belege/barzahlung', headers: auth(),
      payload: {
        kasseId,
        positionen: [{ bezeichnung: 'Artikel', preisBruttoCent: 700, mwstSatz: 'normal', menge: 1 }],
        zahlung: { barCent: 700, karteCent: 0, sonstigeCent: 0 },
        kundeId: kunde2,
      },
    })
    expect(beleg.statusCode).toBe(201)

    const res = await srv.fastify.inject({
      method: 'GET', url: `/api/kunden/${kunde2}/belege`, headers: auth(),
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as unknown[]).length).toBeGreaterThanOrEqual(1)
  })

  it('Mahnung: vermerkt Stufe und Tag, nur offene Posten eines Kunden, am selben Tag nicht doppelt', async () => {
    const kunde  = await neuerKunde('Säumig')
    const a      = await neuerPosten(1000, kunde)
    const b      = await neuerPosten(2000, kunde)
    const fremd  = await neuerPosten(3000, await neuerKunde('Andere'))
    const mahnen = (postenIds: string[], stufe: number) =>
      srv.fastify.inject({ method: 'POST', url: '/api/offene-posten/mahnung', headers: auth(), payload: { postenIds, stufe } })
    expect(a.mahnungen).toEqual([])

    const erste = await mahnen([a.id, b.id], 1)
    expect(erste.statusCode, erste.body).toBe(200)
    await mahnen([a.id], 1)
    await mahnen([a.id], 2)
    const liste = (await srv.fastify.inject({ method: 'GET', url: `/api/offene-posten?kundeId=${kunde}`, headers: auth() })).json() as OffenerPostenResponse[]
    expect(liste.find(p => p.id === a.id)!.mahnungen.map(m => m.stufe)).toEqual([1, 2])
    expect(liste.find(p => p.id === b.id)!.mahnungen).toMatchObject([{ stufe: 1, datum: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }])

    expect((await mahnen([a.id, fremd.id], 1)).statusCode).toBe(400)
    expect((await mahnen([a.id], 5)).statusCode).toBe(400)
    await zahlung(b.id, 2000)
    expect((await mahnen([a.id, b.id], 2)).statusCode).toBe(409)
  })

  it('Kundennummer: frei wählbar, nur einmal, gezählt wird ab der zuletzt eingegebenen; Übernahme verstellt nichts', async () => {
    const senden = (method: 'POST' | 'PUT' | 'PATCH', url: string, payload: object) => srv.fastify.inject({ method, url: `/api${url}`, headers: auth(), payload })
    const neu    = (payload: object) => senden('POST', '/kunden', { nachname: 'Nr', ...payload })
    const naechste = async () => (await srv.fastify.inject({ method: 'GET', url: '/api/kunden/naechste-nummer', headers: auth() })).json().nummer as number

    await neu({ nummer: 1400, zaehlungBehalten: true })
    await neu({ nummer: 8999, zaehlungBehalten: true })
    expect(await naechste()).toBeLessThan(1400)

    const a = await neu({ nummer: 1398 })
    expect(a.statusCode, a.body).toBe(201)
    expect((await neu({})).json().nummer).toBe(1399)
    expect(await naechste()).toBe(1401)

    const doppelt = await neu({ nummer: 1400 })
    expect(doppelt.statusCode).toBe(409)
    expect(doppelt.json().fehler).toContain('1400')
    expect(await naechste()).toBe(1401)

    const gleichzeitig = await Promise.all([neu({}), neu({}), neu({})])
    expect(gleichzeitig.map(r => r.json().nummer).sort()).toEqual([1401, 1402, 1403])

    const id = a.json().id as string
    expect((await senden('PUT', `/kunden/${id}`, { nummer: 1400 })).statusCode).toBe(409)
    expect((await senden('PUT', `/kunden/${id}`, { nummer: 1398, ort: 'Graz' })).json()).toMatchObject({ nummer: 1398, ort: 'Graz' })
    expect(await naechste()).toBe(1404)
    expect((await senden('PUT', `/kunden/${id}`, { nummer: 2000 })).json().nummer).toBe(2000)
    expect(await naechste()).toBe(2001)

    expect((await senden('PATCH', '/mandanten/stammdaten', { kundennummerNaechste: 1398 })).statusCode).toBeLessThan(300)
    expect(await naechste()).toBe(1398)
    // Mitten in einen vergebenen Block gesetzt: erst die Nummer dahinter ist frei
    await senden('PATCH', '/mandanten/stammdaten', { kundennummerNaechste: 1399 })
    expect(await naechste()).toBe(1404)
    expect((await neu({ nummer: 0 })).statusCode).toBe(400)
  })
})
