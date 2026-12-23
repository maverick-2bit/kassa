/**
 * Integrationstest: Geräte-Schlüssel (Windows Hello, Face ID, Fingerabdruck).
 *
 * Kernpunkt: Ein Gerät mit leerem Browserspeicher bekommt ohne neuen Code die Freigabe DESSELBEN Geräts zurück — und
 * sonst niemand: gesperrte Geräte, fremde Adressen, wiederholte oder abgelaufene Antworten kommen nicht hinein.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import type { GeraeteListe, LoginResponse } from '@kassa/shared'
import { appGeraete, auditLogs, geraeteSchluessel } from '../../src/db/schema.js'
import {
  AUFGABE_GUELTIG_MS, GeraeteSchluesselDienst, schluesselHost,
} from '../../src/services/geraete-schluessel.service.js'
import { buildTestServer, TEST_JWT_SECRET, TEST_SETUP_TOKEN, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'
import { TestSchluessel } from './helpers/testSchluessel.js'

const PASSWORT = 'schluessel-passwort-123'
const ORIGIN   = 'https://kasse.beispiel.at'

const fo = () => ({
  kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
  startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'GS-PW' }),
  kasseAusserBetriebNehmen: vi.fn(),
}) as unknown as FinanzOnlineClient

const einrichtung = (nr: number) => ({
  firmenname: `Schlüssel ${nr} GmbH`, uid: `ATU7777770${nr}`, kassenId: `GS-00${nr}`,
  finanzOnline: { teilnehmerId: `TID-GS-${nr}`, benutzerkennung: `BID-GS-${nr}`, pin: `PIN-GS-${nr}` },
  umgebung: 'test', admin: { name: `Admin ${nr}`, email: `admin${nr}@schluessel.at`, passwort: PASSWORT },
})

describe('Geräte-Schlüssel (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let admin: LoginResponse
  let kellner = ''
  let ip = 1

  // Je Anfrage eine andere Absender-Adresse: das Limit je IP prüft ein eigener Test
  const post = (url: string, payload?: object, token?: string, remoteAddress = `10.0.0.${ip++ % 250 + 1}`) =>
    srv.fastify.inject({
      method: 'POST', url, remoteAddress, ...(payload ? { payload } : {}),
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    })
  const login = (geraetToken?: string, nr = 1) =>
    post('/api/auth/login', { email: `admin${nr}@schluessel.at`, passwort: PASSWORT, ...(geraetToken ? { geraetToken } : {}) })
  const aufgabe = async (url: string, token?: string) => {
    const res = await post(url, undefined, token)
    expect(res.statusCode).toBe(200)
    return (res.json() as { challenge: string }).challenge
  }
  const EINRICHTEN = '/api/geraete/schluessel/optionen'
  const AUSWEISEN  = '/api/geraete/schluessel/ausweisen-optionen'
  const sichern = async (s: TestSchluessel, token = admin.token) =>
    post('/api/geraete/schluessel', s.einrichten(await aufgabe(EINRICHTEN, token)), token)
  const ausweisen = async (s: TestSchluessel) => post('/api/geraete/schluessel/ausweisen', s.ausweisen(await aufgabe(AUSWEISEN)))
  const liste = async (token = admin.token) => (await srv.fastify.inject({
    method: 'GET', url: '/api/geraete', headers: { authorization: `Bearer ${token}` },
  })).json() as GeraeteListe
  /** Zweites Gerät desselben Betriebs, per Code freigegeben */
  const neuesGeraet = async (name: string): Promise<LoginResponse> => {
    const { code } = (await post('/api/geraete/code', { name }, admin.token)).json() as { code: string }
    const { geraetToken } = (await post('/api/geraete/einloesen', { code })).json() as { geraetToken: string }
    const res = await login(geraetToken)
    expect(res.statusCode).toBe(200)
    return res.json() as LoginResponse
  }

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, {
      finanzOnlineClient: fo(),
      config: { DATABASE_URL: idb.url, GERAETE_FREIGABE: true, LOGIN_RATE_LIMIT_MAX: 10_000, CORS_ORIGIN: ORIGIN },
    })
    expect((await post('/api/setup', einrichtung(1))).statusCode).toBe(201)
    expect((await srv.fastify.inject({
      method: 'POST', url: '/api/setup', headers: { 'x-setup-token': TEST_SETUP_TOKEN }, payload: einrichtung(2),
    })).statusCode).toBe(201)
    admin = (await login()).json() as LoginResponse
    const angelegt = await post('/api/users', {
      name: 'Kellner', email: 'kellner@schluessel.at', passwort: PASSWORT, rolle: 'kellner',
      berechtigungen: ['kasse'], kassenIds: [admin.kassen[0]!.id],
    }, admin.token)
    expect(angelegt.statusCode).toBe(201)
    kellner = ((await post('/api/auth/login', {
      email: 'kellner@schluessel.at', passwort: PASSWORT, geraetToken: admin.geraetToken,
    })).json() as LoginResponse).token
  })
  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  it('Browser geleert: mit dem Schlüssel kommt dasselbe Gerät ohne neuen Code wieder hinein', async () => {
    const s = new TestSchluessel(ORIGIN)
    expect((await liste()).geraete[0]).toMatchObject({ dieses: true, hatSchluessel: false })
    expect((await sichern(s)).statusCode).toBe(200)
    expect(await liste()).toMatchObject({ schluesselMoeglich: true, geraete: [{ dieses: true, hatSchluessel: true }] })

    // Alles weg: ohne Merkmal kein Zutritt
    expect((await login()).statusCode).toBe(403)
    for (let i = 0; i < 2; i++) {
      const res = await ausweisen(s)
      expect(res.statusCode).toBe(200)
      const wieder = await login((res.json() as { geraetToken: string }).geraetToken)
      expect(wieder.statusCode).toBe(200)
      // Kein neues Gerät: dasselbe wie zuvor
      const l = await liste((wieder.json() as LoginResponse).token)
      expect(l.geraete).toHaveLength(1)
      expect(l.geraete[0]!.dieses).toBe(true)
    }
    const log = await idb.db.select().from(auditLogs).where(eq(auditLogs.aktion, 'geraet.freigegeben'))
    expect(log.map(l => l.details)).toContainEqual(expect.objectContaining({ weg: 'schluessel' }))
  })

  it('der Schlüssel ersetzt keine Anmeldung und gilt nicht für einen anderen Betrieb', async () => {
    const s = new TestSchluessel(ORIGIN)
    expect((await sichern(s)).statusCode).toBe(200)
    const { geraetToken } = (await ausweisen(s)).json() as { geraetToken: string }
    expect((await post('/api/auth/login', { email: 'admin1@schluessel.at', passwort: 'falsch-falsch', geraetToken })).statusCode).toBe(401)
    // Betrieb 2: sein erstes Gerät ist ein anderes — das Merkmal von Betrieb 1 zählt dort nicht
    expect((await login(undefined, 2)).statusCode).toBe(200)
    expect((await login(geraetToken, 2)).statusCode).toBe(403)
  })

  it('neu eingerichtet ersetzt den alten Schlüssel', async () => {
    const [alt, neu] = [new TestSchluessel(ORIGIN), new TestSchluessel(ORIGIN)]
    expect((await sichern(alt)).statusCode).toBe(200)
    expect((await sichern(neu)).statusCode).toBe(200)
    expect((await ausweisen(alt)).statusCode).toBe(404)
    expect((await ausweisen(neu)).statusCode).toBe(200)
  })

  it('gesperrtes Gerät: der Schlüssel ist sofort wertlos', async () => {
    const zweites = await neuesGeraet('Laptop Büro')
    const s = new TestSchluessel(ORIGIN)
    expect((await sichern(s, zweites.token)).statusCode).toBe(200)
    expect((await ausweisen(s)).statusCode).toBe(200)
    const g = (await liste()).geraete.find(x => x.name === 'Laptop Büro')!
    expect((await post(`/api/geraete/${g.id}/sperren`, undefined, admin.token)).statusCode).toBe(200)
    expect((await ausweisen(s)).statusCode).toBe(404)
  })

  it('eine Antwort gilt nur einmal, nur für ihren Zweck und nur mit Prüfung durch das Gerät', async () => {
    const s = new TestSchluessel(ORIGIN)
    expect((await sichern(s)).statusCode).toBe(200)

    const antwort = s.ausweisen(await aufgabe(AUSWEISEN))
    expect((await post('/api/geraete/schluessel/ausweisen', antwort)).statusCode).toBe(200)
    expect((await post('/api/geraete/schluessel/ausweisen', antwort)).statusCode).toBe(400)
    // Aufgabe aus dem Einrichten, erfundene Aufgabe, ohne PIN/Finger/Gesicht
    for (const a of [
      s.ausweisen(await aufgabe(EINRICHTEN, admin.token)),
      s.ausweisen(Buffer.alloc(56, 7).toString('base64url')),
      s.ausweisen(await aufgabe(AUSWEISEN), false),
    ]) expect((await post('/api/geraete/schluessel/ausweisen', a)).statusCode).toBe(400)
    // Fremde Unterschrift unter der bekannten Kennung
    const fremd = new TestSchluessel(ORIGIN)
    fremd.zaehler = 50
    const gefaelscht = { ...fremd.ausweisen(await aufgabe(AUSWEISEN)), id: s.id.toString('base64url'), rawId: s.id.toString('base64url') }
    expect((await post('/api/geraete/schluessel/ausweisen', gefaelscht)).statusCode).toBe(400)
    // Danach geht der echte weiter
    expect((await ausweisen(s)).statusCode).toBe(200)
  })

  it('nachgebaute Seite unter anderer Adresse: abgelehnt', async () => {
    const s = new TestSchluessel(ORIGIN)
    expect((await sichern(s)).statusCode).toBe(200)
    const falsch = new TestSchluessel('https://kasse.betrug.at')
    expect((await sichern(falsch)).statusCode).toBe(400)
    // Der alte Schlüssel bleibt nach einem abgelehnten Versuch bestehen
    expect((await ausweisen(s)).statusCode).toBe(200)
  })

  it('einrichten: nur Admins, nur mit der eigenen Aufgabe, nur mit Prüfung durch das Gerät', async () => {
    const s = new TestSchluessel(ORIGIN)
    expect((await post(EINRICHTEN)).statusCode).toBe(401)
    expect((await post(EINRICHTEN, undefined, kellner)).statusCode).toBe(403)
    expect((await post('/api/geraete/schluessel', s.einrichten('x'), kellner)).statusCode).toBe(403)
    const zweites = await neuesGeraet('Tablet')
    // Aufgabe von Gerät 1, eingereicht von Gerät 2
    const fremd = s.einrichten(await aufgabe(EINRICHTEN, admin.token))
    expect((await post('/api/geraete/schluessel', fremd, zweites.token)).statusCode).toBe(400)
    const ohne = s.einrichten(await aufgabe(EINRICHTEN, admin.token), false)
    expect((await post('/api/geraete/schluessel', ohne, admin.token)).statusCode).toBe(400)
  })

  it('eine schon vergebene Kennung lässt sich nicht an ein zweites Gerät hängen', async () => {
    const s = new TestSchluessel(ORIGIN)
    expect((await sichern(s)).statusCode).toBe(200)
    const zweites = await neuesGeraet('Handy Chef')
    expect((await sichern(s, zweites.token)).statusCode).not.toBe(200)
    expect(await idb.db.select().from(geraeteSchluessel)
      .where(eq(geraeteSchluessel.credentialId, s.id.toString('base64url')))).toHaveLength(1)
  })

  it('die öffentlichen Routen sind je IP begrenzt', async () => {
    for (const url of [AUSWEISEN, '/api/geraete/schluessel/ausweisen']) {
      const codes: number[] = []
      for (let i = 0; i < 12; i++) codes.push((await post(url, {}, undefined, '10.9.9.9')).statusCode)
      expect(codes.at(-1)).toBe(429)
    }
  })

  it('Aufgaben laufen ab', async () => {
    let uhr = Date.now()
    const dienst = new GeraeteSchluesselDienst({ db: idb.db, jwtSecret: TEST_JWT_SECRET, basisUrl: ORIGIN, jetzt: () => uhr })
    const [g] = await idb.db.select().from(appGeraete).where(eq(appGeraete.name, 'Tablet'))
    const s = new TestSchluessel(ORIGIN)
    const o1 = (await dienst.einrichtenOptionen(g!.mandantId, g!.id))!
    expect(await dienst.einrichten(g!.mandantId, g!.id, s.einrichten(o1.challenge) as never)).toBe(true)
    const o2 = (await dienst.ausweisenOptionen())!
    uhr += AUFGABE_GUELTIG_MS
    expect(await dienst.ausweisen(s.ausweisen(o2.challenge) as never)).toEqual({ ok: false, grund: 'ungueltig' })
    const o3 = (await dienst.ausweisenOptionen())!
    expect(await dienst.ausweisen(s.ausweisen(o3.challenge) as never)).toMatchObject({ ok: true, geraetId: g!.id })
  })

  it('nur unter https mit Namen (oder localhost) möglich', () => {
    expect(schluesselHost('https://kasse.beispiel.at')).toBe('kasse.beispiel.at')
    expect(schluesselHost('http://localhost:5173')).toBe('localhost')
    for (const url of ['http://kasse.beispiel.at', 'https://192.168.1.50', 'https://[::1]', null]) expect(schluesselHost(url)).toBeNull()
  })
})
