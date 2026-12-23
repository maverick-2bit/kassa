/**
 * Integrationstest: Gerätefreigabe (GERAETE_FREIGABE=true) — Kassen, die über das Internet erreichbar sind.
 *
 * Kernpunkte: Das erste Gerät gibt sich per E-Mail-Anmeldung eines Admins frei, jedes weitere braucht einen Code.
 * Ohne Freigabe wird kein PIN geprüft. Ein gesperrtes Gerät ist sofort draußen, auch mit laufender Anmeldung und
 * offenem Ereignis-Strom. Ausgeschaltet (Kassen vor Ort) ändert sich nichts.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import type { AppGeraet, GeraeteListe, LoginResponse } from '@kassa/shared'
import { appGeraete, auditLogs, geraeteCodes, mandanten } from '../../src/db/schema.js'
import { GeraeteFreigabe, CODE_GUELTIG_MS, MAX_FEHLVERSUCHE } from '../../src/services/geraete-freigabe.service.js'
import { buildTestServer, TEST_JWT_SECRET, TEST_SETUP_TOKEN, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const PASSWORT = 'freigabe-passwort-123'

function fo(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'GF-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}

const einrichtung = (nr: number) => ({
  firmenname: `Freigabe ${nr} GmbH`,
  uid:        `ATU6666660${nr}`,
  kassenId:   `GF-00${nr}`,
  finanzOnline: { teilnehmerId: `TID-GF-${nr}`, benutzerkennung: `BID-GF-${nr}`, pin: `PIN-GF-${nr}` },
  umgebung: 'test',
  admin: { name: `Admin ${nr}`, email: `admin${nr}@freigabe.at`, passwort: PASSWORT },
})

describe('Gerätefreigabe (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let erstes: LoginResponse
  let kasseId = ''

  const h = (token: string) => ({ authorization: `Bearer ${token}` })
  const post = (url: string, payload: object, token?: string) =>
    srv.fastify.inject({ method: 'POST', url, payload, ...(token ? { headers: h(token) } : {}) })
  const login = (geraetToken?: string, nr = 1) =>
    post('/api/auth/login', { email: `admin${nr}@freigabe.at`, passwort: PASSWORT, ...(geraetToken ? { geraetToken } : {}) })
  const pinLogin = (pin: string, geraetToken?: string) =>
    post('/api/auth/pin-login', { kasseId, pin, ...(geraetToken ? { geraetToken } : {}) })
  const me = async (token: string) =>
    (await srv.fastify.inject({ method: 'GET', url: '/api/auth/me', headers: h(token) })).statusCode
  const liste = async (token = erstes.token) =>
    (await srv.fastify.inject({ method: 'GET', url: '/api/geraete', headers: h(token) })).json() as GeraeteListe
  const geraet = async (name: string): Promise<AppGeraet> => (await liste()).geraete.find(g => g.name === name)!

  /** Ein Admin erzeugt einen Code, das neue Gerät löst ihn ein */
  const freigeben = async (name: string): Promise<string> => {
    const code = await post('/api/geraete/code', { name }, erstes.token)
    expect(code.statusCode).toBe(200)
    const res = await post('/api/geraete/einloesen', { code: (code.json() as { code: string }).code })
    expect(res.statusCode).toBe(200)
    return (res.json() as { geraetToken: string }).geraetToken
  }

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, {
      finanzOnlineClient: fo(),
      config: { DATABASE_URL: idb.url, GERAETE_FREIGABE: true, LOGIN_RATE_LIMIT_MAX: 10_000 },
    })
    expect((await post('/api/setup', einrichtung(1))).statusCode).toBe(201)
    expect((await srv.fastify.inject({
      method: 'POST', url: '/api/setup', headers: { 'x-setup-token': TEST_SETUP_TOKEN }, payload: einrichtung(2),
    })).statusCode).toBe(201)

    const res = await login()
    expect(res.statusCode).toBe(200)
    erstes  = res.json() as LoginResponse
    kasseId = erstes.kassen[0]!.id
    await idb.db.update(mandanten).set({ modulZeiterfassungAktiv: true })

    const pin = await srv.fastify.inject({
      method: 'POST', url: '/api/users', headers: h(erstes.token),
      payload: {
        name: 'Kellner', email: 'kellner@freigabe.at', passwort: PASSWORT, rolle: 'kellner',
        berechtigungen: ['kasse'], kassenIds: [kasseId], pin: '471108',
      },
    })
    expect(pin.statusCode).toBe(201)
  })

  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  it('das erste Gerät gibt sich mit der E-Mail-Anmeldung des Admins frei', async () => {
    const l = await liste()
    expect(l.aktiv).toBe(true)
    expect(l.geraete).toHaveLength(1)
    expect(l.geraete[0]).toMatchObject({ name: 'Erstes Gerät', art: 'app', dieses: true, gesperrtAt: null })
    expect(await me(erstes.token)).toBe(200)
  })

  it('neue Betriebe beginnen mit 6-stelligen PINs', () => {
    expect(erstes.mandant.pinLaenge).toBe(6)
  })

  it('ein zweites Gerät kommt auch mit richtigem Passwort nicht hinein', async () => {
    const res = await login()
    expect(res.statusCode).toBe(403)
    expect(res.json()).toMatchObject({ code: 'geraet_nicht_freigegeben' })
  })

  it('falsches Passwort verrät nichts über die Freigabe', async () => {
    const res = await post('/api/auth/login', { email: 'admin1@freigabe.at', passwort: 'falsch-falsch' })
    expect(res.statusCode).toBe(401)
    expect(res.json()).not.toHaveProperty('code')
  })

  it('ohne Freigabe wird kein PIN geprüft: richtig und falsch sehen gleich aus', async () => {
    for (const pin of ['471108', '000000']) {
      const res = await pinLogin(pin)
      expect(res.statusCode).toBe(403)
      expect(res.json()).toMatchObject({ code: 'geraet_nicht_freigegeben' })
    }
    const stempel = await post('/api/zeiterfassung/stempeln', { kasseId, pin: '471108' })
    expect(stempel.statusCode).toBe(403)
    expect(stempel.json()).toMatchObject({ code: 'geraet_nicht_freigegeben' })
  })

  it('mit Code freigegeben: PIN-Anmeldung geht, der Code gilt nur einmal', async () => {
    const code = (await post('/api/geraete/code', { name: 'Handy Anna' }, erstes.token)).json() as { code: string }
    expect(code.code).toMatch(/^\d{6}$/)
    // Nur der HMAC liegt in der Datenbank
    const [zeile] = await idb.db.select().from(geraeteCodes)
    expect(zeile!.codeHash).not.toContain(code.code)

    const eingeloest = await post('/api/geraete/einloesen', { code: code.code })
    expect(eingeloest.statusCode).toBe(200)
    expect((await post('/api/geraete/einloesen', { code: code.code })).statusCode).toBe(404)

    const { geraetToken } = eingeloest.json() as { geraetToken: string }
    const res = await pinLogin('471108', geraetToken)
    expect(res.statusCode).toBe(200)
    const anmeldung = res.json() as LoginResponse
    expect(await me(anmeldung.token)).toBe(200)
    // Das erneuerte Merkmal bleibt dasselbe freigegebene Gerät
    expect((await pinLogin('471108', anmeldung.geraetToken)).statusCode).toBe(200)
    expect((await pinLogin('000000', geraetToken)).statusCode).toBe(401)
    expect((await liste()).geraete.filter(g => g.name === 'Handy Anna')).toHaveLength(1)
  })

  it('gesperrt: laufende Anmeldung, neue Anmeldung und Merkmal gelten sofort nicht mehr', async () => {
    const geraetToken = await freigeben('Verlorenes Tablet')
    const anmeldung = (await pinLogin('471108', geraetToken)).json() as LoginResponse
    expect(await me(anmeldung.token)).toBe(200)

    const { id } = await geraet('Verlorenes Tablet')
    expect((await post(`/api/geraete/${id}/sperren`, {}, erstes.token)).statusCode).toBe(200)

    expect(await me(anmeldung.token)).toBe(401)
    expect((await pinLogin('471108', geraetToken)).statusCode).toBe(403)
    expect((await login(geraetToken)).statusCode).toBe(403)
    expect((await geraet('Verlorenes Tablet')).gesperrtAt).not.toBeNull()
    expect(await me(erstes.token)).toBe(200)

    const aktionen = (await idb.db.select({ aktion: auditLogs.aktion }).from(auditLogs)).map(a => a.aktion)
    expect(aktionen).toEqual(expect.arrayContaining(['geraet.code_erzeugt', 'geraet.freigegeben', 'geraet.gesperrt', 'login.geraet_unbekannt']))
  })

  it('gesperrt: der offene Ereignis-Strom wird geschlossen und öffnet sich nicht wieder', async () => {
    const anmeldung = (await pinLogin('471108', await freigeben('Strom-Gerät'))).json() as LoginResponse
    const basis = await srv.fastify.listen({ port: 0, host: '127.0.0.1' })
    const strom = await fetch(`${basis}/sse/events?token=${encodeURIComponent(anmeldung.token)}`)
    expect(strom.status).toBe(200)
    const zuEnde = strom.text().then(() => 'zu', () => 'zu')

    const { id } = await geraet('Strom-Gerät')
    await post(`/api/geraete/${id}/sperren`, {}, erstes.token)
    const ergebnis = await Promise.race([zuEnde, new Promise(r => setTimeout(() => r('noch offen'), 5_000))])
    expect(ergebnis).toBe('zu')
    expect((await fetch(`${basis}/sse/events?token=${encodeURIComponent(anmeldung.token)}`)).status).toBe(401)
  })

  it('das eigene Gerät und Geräte fremder Betriebe lassen sich nicht sperren', async () => {
    const eigenes = (await liste()).geraete.find(g => g.dieses)!
    expect((await post(`/api/geraete/${eigenes.id}/sperren`, {}, erstes.token)).statusCode).toBe(409)

    const zweiter = (await login(undefined, 2)).json() as LoginResponse
    expect((await post(`/api/geraete/${eigenes.id}/sperren`, {}, zweiter.token)).statusCode).toBe(404)
    expect((await liste(zweiter.token)).geraete).toHaveLength(1)
    expect(await me(erstes.token)).toBe(200)
  })

  it('ein Merkmal des anderen Betriebs zählt nicht', async () => {
    const fremdes = (await idb.db.select().from(appGeraete)).find(g => g.mandantId !== erstes.user.mandantId)!
    const geraetToken = srv.fastify.geraetVertrauen.ausstellen(fremdes.mandantId, fremdes.id)
    expect((await pinLogin('471108', geraetToken)).statusCode).toBe(403)
  })

  it('eine Anmeldung ohne Geräte-ID (vor dem Einschalten ausgestellt) gilt nicht mehr', async () => {
    const alt = srv.signTestToken({ sub: erstes.user.id, mandantId: erstes.user.mandantId, rolle: 'admin' })
    expect(await me(alt)).toBe(401)
  })

  it('nur Admins verwalten Geräte', async () => {
    const kellner = (await pinLogin('471108', await freigeben('Kellner-Handy'))).json() as LoginResponse
    expect((await srv.fastify.inject({ method: 'GET', url: '/api/geraete', headers: h(kellner.token) })).statusCode).toBe(403)
    expect((await post('/api/geraete/code', { name: 'X' }, kellner.token)).statusCode).toBe(403)
  })

  it('Küchenbildschirm: kein Dauer-QR, per Code verbunden und einzeln sperrbar', async () => {
    expect((await post('/api/kds/geraete-token', {}, erstes.token)).statusCode).toBe(409)

    const { code } = (await post('/api/kds/einrichtungscode', {}, erstes.token)).json() as { code: string }
    // Ein KDS-Code gibt keine Kasse frei
    expect((await post('/api/geraete/einloesen', { code })).statusCode).toBe(404)
    const { token } = (await post('/api/kds/einrichtungscode/einloesen', { code })).json() as { token: string }
    const bons = () => srv.fastify.inject({ method: 'GET', url: '/api/kds/bons?station=kueche', headers: h(token) })
    expect((await bons()).statusCode).toBe(200)

    const g = await geraet('Küchenbildschirm')
    expect(g.art).toBe('kds')
    await post(`/api/geraete/${g.id}/sperren`, {}, erstes.token)
    expect((await bons()).statusCode).toBe(401)
  })

  it('sind alle Geräte gesperrt, gibt sich nicht wieder jedes neue von selbst frei', async () => {
    const mandantId = erstes.user.mandantId
    const vorher = await idb.db.select().from(appGeraete).where(eq(appGeraete.mandantId, mandantId))
    await idb.db.update(appGeraete).set({ widerrufenAt: new Date() }).where(eq(appGeraete.mandantId, mandantId))
    try {
      expect((await login()).statusCode).toBe(403)
    } finally {
      for (const g of vorher) {
        await idb.db.update(appGeraete).set({ widerrufenAt: g.widerrufenAt }).where(eq(appGeraete.id, g.id))
      }
    }
  })

  it('abgelaufene Codes gelten nicht; zu viele Fehlversuche bremsen die ganze Kassa', async () => {
    let uhr = Date.now()
    const f = new GeraeteFreigabe({ db: idb.db, aktiv: true, jwtSecret: TEST_JWT_SECRET, jetzt: () => uhr })
    const { code } = await f.codeErzeugen(erstes.user.mandantId, 'Spät', 'app')
    uhr += CODE_GUELTIG_MS + 1
    expect(await f.einloesen(code, 'app')).toEqual({ ok: false, grund: 'unbekannt' })

    const neu = await f.codeErzeugen(erstes.user.mandantId, 'Gebremst', 'app')
    const falsch = neu.code === '000000' ? '000001' : '000000'
    for (let i = 0; i < MAX_FEHLVERSUCHE - 1; i++) await f.einloesen(falsch, 'app')
    expect(await f.einloesen(neu.code, 'app')).toEqual({ ok: false, grund: 'zu_viele' })
  })

  it('gleichzeitig eingelöst: genau ein Gerät bekommt den Code', async () => {
    const { code } = (await post('/api/geraete/code', { name: 'Doppelt' }, erstes.token)).json() as { code: string }
    const codes = await Promise.all(Array.from({ length: 5 }, async () =>
      (await srv.fastify.geraeteFreigabe.einloesen(code, 'app')).ok))
    expect(codes.filter(Boolean)).toHaveLength(1)
  })
})

describe('Gerätefreigabe ausgeschaltet (Kassen vor Ort)', () => {
  let idb: IntegrationsDb
  let srv: TestServer

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: fo(), config: { DATABASE_URL: idb.url } })
    expect((await srv.fastify.inject({ method: 'POST', url: '/api/setup', payload: einrichtung(1) })).statusCode).toBe(201)
  })
  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  it('jedes Gerät darf sich anmelden, es entsteht kein Geräte-Eintrag', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await srv.fastify.inject({
        method: 'POST', url: '/api/auth/login', payload: { email: 'admin1@freigabe.at', passwort: PASSWORT },
      })
      expect(res.statusCode).toBe(200)
      const { token } = res.json() as LoginResponse
      const l = await srv.fastify.inject({ method: 'GET', url: '/api/geraete', headers: { authorization: `Bearer ${token}` } })
      expect(l.json()).toEqual({ aktiv: false, schluesselMoeglich: false, geraete: [] })
      const code = await srv.fastify.inject({
        method: 'POST', url: '/api/geraete/code', headers: { authorization: `Bearer ${token}` }, payload: { name: 'X' },
      })
      expect(code.statusCode).toBe(409)
    }
    expect(await idb.db.select().from(appGeraete)).toHaveLength(0)
    expect((await srv.fastify.inject({ method: 'POST', url: '/api/geraete/einloesen', payload: { code: '123456' } })).statusCode).toBe(409)
  })
})
