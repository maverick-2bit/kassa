/**
 * Integrationstest: Rechnungsdatum abweichend vom heutigen Tag, beim Erstellen und nachträglich.
 * Die Kassa warnt (Reihenfolge der Nummern, Jahr, Monat, schon versendet), gebucht werden kann mit `trotzdem`.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { eq, like } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import type { SammelrechnungResponse } from '@kassa/shared'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'
import { auditLogs, mandanten, offenePosten, sammelrechnungen } from '../../src/db/schema.js'
import { holeRechnungsBuchungen } from '../../src/services/rechnungs-buchungen.service.js'

const EMAIL = 'admin@rechnungsdatum.at'
const PASSWORT = 'rechnungsdatum-passwort-123'

const foClient = {
  kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
  startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'ITEST-PW' }),
  kasseAusserBetriebNehmen: vi.fn(),
} as unknown as FinanzOnlineClient

const JAHR = Number(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date()).slice(0, 4))

describe('Rechnungsdatum (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let token: string
  let kasseId: string
  let kundeId: string
  let mandantId: string

  const ruf = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    srv.fastify.inject({ method, url: `/api${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) })
  const ok = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object): Promise<T> => {
    const res = await ruf(method, url, payload)
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300)
    return res.json() as T
  }
  const lieferschein = async () => (await ok<{ id: string }>('POST', '/lieferscheine', {
    kasseId, kundeId, positionen: [{ bezeichnung: 'Kabel', menge: 1, einzelpreisBreutto: 0, einzelpreisNettoCent: 1000, mwstSatz: 'normal' }],
  })).id
  const verrechne = async (zusatz: object) => ruf('POST', '/sammelrechnungen', { lieferscheinIds: [await lieferschein()], ...zusatz })
  const setze     = (id: string, datum: string, trotzdem?: boolean) => ruf('POST', `/sammelrechnungen/${id}/datum`, { datum, ...(trotzdem ? { trotzdem } : {}) })
  const warnung   = (res: { statusCode: number; json: () => unknown }) => {
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ code: 'datum_warnung' })
    return (res.json() as { fehler: string }).fehler
  }

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: foClient })
    const setup = await srv.fastify.inject({
      method: 'POST', url: '/api/setup',
      payload: {
        firmenname: 'Auftragskette Test GmbH', uid: 'ATU99999918', kassenId: 'DATUM-001',
        finanzOnline: { teilnehmerId: 'TID', benutzerkennung: 'BID', pin: 'PIN' },
        umgebung: 'test', admin: { name: 'Admin', email: EMAIL, passwort: PASSWORT },
      },
    })
    if (setup.statusCode !== 201) throw new Error(`Setup (${setup.statusCode}): ${setup.body}`)
    const login = (await srv.fastify.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, passwort: PASSWORT } })).json()
    token   = login.token
    kasseId = login.kassen[0].id

    await ok('PATCH', '/mandanten/stammdaten', { auftragNettoPreise: true, belegnummernFormat: 'jahr' })
    kundeId = (await ok<{ id: string }>('POST', '/kunden', { firma: 'Gasthaus Kette', ort: 'Judenburg' })).id
    mandantId = (await idb.db.select({ id: mandanten.id }).from(mandanten).limit(1))[0]!.id
  })

  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  const VORJAHR = JAHR - 1
  const NR      = VORJAHR * 100000
  const tagVon  = (d: Date | string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date(d))
  const postenTag = async (id: string) => tagVon((await idb.db.select({ d: offenePosten.datum }).from(offenePosten).where(eq(offenePosten.sammelrechnungId, id)))[0]!.d)
  const umsatz    = async (von: string, bis: string) => (await holeRechnungsBuchungen(idb.db, mandantId, [kasseId], von, bis)).length
  let a: SammelrechnungResponse, b: SammelrechnungResponse

  it('ohne Datum bleibt alles wie bisher; heute braucht keine Rückfrage', async () => {
    const ohne = await verrechne({})
    expect(ohne.statusCode).toBe(201)
    expect(ohne.json()).toMatchObject({ nummer: JAHR * 100000 + 1 })
    const heute = await verrechne({ datum: tagVon(new Date()) })
    expect(heute.statusCode, heute.body).toBe(201)
    expect(heute.json()).toMatchObject({ nummer: JAHR * 100000 + 2 })
    expect(await idb.db.select().from(auditLogs).where(like(auditLogs.aktion, 'rechnung.datum%'))).toHaveLength(0)
  })

  it('Datum im Vorjahr: Nummer, offener Posten und Umsatz gehören ins Vorjahr', async () => {
    const res = await verrechne({ datum: `${VORJAHR}-12-20`, trotzdem: true })
    expect(res.statusCode, res.body).toBe(201)
    a = res.json() as SammelrechnungResponse
    expect(a.nummer).toBe(NR + 1)
    expect(tagVon(a.datum)).toBe(`${VORJAHR}-12-20`)
    expect(a.datumAenderungen).toBeUndefined()
    expect(await postenTag(a.id)).toBe(`${VORJAHR}-12-20`)
    expect(await umsatz(`${VORJAHR}-12-20`, `${VORJAHR}-12-20`)).toBe(1)
  })

  it('warnt beim Erstellen mit der betroffenen Rechnung, bucht nichts und mit „trotzdem" doch', async () => {
    const ls  = await lieferschein()
    const neu = (zusatz: object) => ruf('POST', '/sammelrechnungen', { lieferscheinIds: [ls], datum: `${VORJAHR}-12-10`, ...zusatz })
    expect(warnung(await neu({}))).toContain(`R${VORJAHR}001 vom 20.12.${VORJAHR}`)
    expect(await ok<{ status: string }>('GET', `/lieferscheine/${ls}`)).toMatchObject({ status: 'offen' })
    const res = await neu({ trotzdem: true })
    expect(res.statusCode, res.body).toBe(201)
    b = res.json() as SammelrechnungResponse
    expect(b.nummer).toBe(NR + 2)
  })

  it('ändert das Datum nachträglich samt offenem Posten und hält fest, wer es wann geändert hat', async () => {
    const res = await setze(a.id, `${VORJAHR}-12-05`)
    expect(res.statusCode, res.body).toBe(200)
    const sr = res.json() as SammelrechnungResponse
    expect(sr.nummer).toBe(NR + 1)
    expect(sr.datumAenderungen).toMatchObject([{ von: 'Admin', alt: `${VORJAHR}-12-20`, neu: `${VORJAHR}-12-05` }])
    expect(await postenTag(a.id)).toBe(`${VORJAHR}-12-05`)
    expect(await umsatz(`${VORJAHR}-12-20`, `${VORJAHR}-12-20`)).toBe(0)
    const [eintrag] = await idb.db.select().from(auditLogs).where(eq(auditLogs.aktion, 'rechnung.datum_geaendert'))
    expect(eintrag!.userId).toBeTruthy()
    expect(eintrag!.details).toMatchObject({ nummer: NR + 1, alt: `${VORJAHR}-12-20`, neu: `${VORJAHR}-12-05` })

    // Gleiches Datum: keine Änderung, kein zweiter Eintrag
    expect((await setze(a.id, `${VORJAHR}-12-05`)).json()).toMatchObject({ datumAenderungen: [{}] })
    expect(await idb.db.select().from(auditLogs).where(eq(auditLogs.aktion, 'rechnung.datum_geaendert'))).toHaveLength(1)
  })

  it('prüft die Reihenfolge in beide Richtungen', async () => {
    expect(warnung(await setze(b.id, `${VORJAHR}-12-01`))).toContain(`Eine frühere Nummer hat schon ein späteres Datum: R${VORJAHR}001 vom 05.12.${VORJAHR}`)
    expect(warnung(await setze(a.id, `${VORJAHR}-12-15`))).toContain(`Eine spätere Nummer hat ein früheres Datum: R${VORJAHR}002 vom 10.12.${VORJAHR}`)
    // Derselbe Tag ist in Ordnung
    expect((await setze(a.id, `${VORJAHR}-12-10`)).statusCode).toBe(200)
  })

  it('warnt bei anderem Jahr, anderem Monat, Zukunft, Mailversand, Buchhaltung und Mahnung', async () => {
    await idb.db.update(sammelrechnungen).set({ emailVersandtAm: new Date(), emailEmpfaenger: 'kunde@example.at', buchhaltungGedrucktAm: new Date() }).where(eq(sammelrechnungen.id, b.id))
    await idb.db.update(offenePosten).set({ mahnungen: [{ stufe: 1 }] }).where(eq(offenePosten.sammelrechnungId, b.id))
    const text = warnung(await setze(b.id, `${JAHR + 1}-02-01`))
    for (const teil of [`gehört zum Jahr ${VORJAHR}`, 'in der Zukunft', `von Dezember ${VORJAHR} nach Februar ${JAHR + 1}`, 'kunde@example.at', 'Buchhaltung', 'gemahnt']) expect(text).toContain(teil)
    expect((await setze(b.id, `${JAHR + 1}-02-01`, true)).statusCode).toBe(200)
    expect(await postenTag(b.id)).toBe(`${JAHR + 1}-02-01`)
  })

  it('lehnt ungültige Daten und stornierte Rechnungen ab', async () => {
    expect((await setze(a.id, `${VORJAHR}-02-30`)).statusCode).toBe(400)
    expect((await verrechne({ datum: 'morgen' })).statusCode).toBe(400)
    await ok('POST', `/sammelrechnungen/${a.id}/stornieren`, {})
    const res = await setze(a.id, `${VORJAHR}-12-09`, true)
    expect(res.statusCode).toBe(409)
    expect(res.json()).not.toHaveProperty('code')
  })
})
