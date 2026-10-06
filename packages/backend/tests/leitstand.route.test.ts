/**
 * GET /api/system/leitstand und POST /api/system/leitstand/test — Verwaltung/Diagnose (nur Admin).
 *
 * Die Routen gehören zu dem PC, auf dem die Kassa läuft (kein Mandant, kein Schreibweg): sie
 * zeigen den Zustand der Status-Meldung und senden auf Wunsch sofort eine Testmeldung. Geprüft
 * werden die Zugriffsregeln (401 ohne Token, 403 ohne Admin-Rolle und mit Geräte-Token), die
 * Anzeige ohne Token und ohne URL-Pfad, das Ergebnis der Testmeldung gegen eine Attrappe des
 * Leitstands, die Fehlerfälle und dass der Server den Heartbeat nicht von selbst startet.
 */

import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { LeitstandPayloadSchema } from '@kassa/shared'
import type { Db } from '../src/db/client.js'
import { buildTestServer, type TestServer } from './helpers/testServer.js'

const keineDb = {} as unknown as Db
const TOKEN = 'tok_Route-0123456789abcdefXYZ'

interface Anfrage { headers: IncomingHttpHeaders; body: string }

async function attrappe(antwort: (n: number) => { status: number; koerper: unknown; kopf?: Record<string, string> }) {
  const anfragen: Anfrage[] = []
  const server: Server = createServer((req, res) => {
    const teile: Buffer[] = []
    req.on('data', (c: Buffer) => teile.push(c))
    req.on('end', () => {
      anfragen.push({ headers: req.headers, body: Buffer.concat(teile).toString('utf8') })
      const a = antwort(anfragen.length)
      res.writeHead(a.status, { 'Content-Type': 'application/json', ...a.kopf })
      res.end(JSON.stringify(a.koerper))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}/api/v1/heartbeat?geheim=abc`,
    anfragen,
    schliessen: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()) }),
  }
}

let aufraeumen: Array<() => Promise<void>> = []
afterEach(async () => { for (const f of aufraeumen.reverse()) await f(); aufraeumen = [] })

async function server(config: Record<string, string> = {}, opts: Parameters<typeof buildTestServer>[1] = {}): Promise<TestServer> {
  const srv = await buildTestServer(keineDb, { ...opts, config: { ...config } })
  aufraeumen.push(() => srv.close())
  return srv
}

const get  = (srv: TestServer, url = '/api/system/leitstand', headers: Record<string, string> = srv.authHeader()) =>
  srv.fastify.inject({ method: 'GET', url, headers })
const post = (srv: TestServer, url = '/api/system/leitstand/test', headers: Record<string, string> = srv.authHeader()) =>
  srv.fastify.inject({ method: 'POST', url, headers })

const NICHT_EINGERICHTET = {
  aktiv: false, urlHost: null, intervallSekunden: null,
  letzteErfolgreicheMeldungAm: null, letzterFehler: null, naechsterVersuchAm: null,
}

describe('Zugriff', () => {
  it.each([['GET', get], ['POST', post]] as const)('%s ohne Token → 401', async (_m, aufruf) => {
    const srv = await server()
    expect((await aufruf(srv, undefined, {})).statusCode).toBe(401)
  })

  it.each([['GET', get], ['POST', post]] as const)('%s als Kellner → 403', async (_m, aufruf) => {
    const srv = await server()
    const res = await aufruf(srv, undefined, srv.authHeader({ rolle: 'kellner' }))
    expect(res.statusCode).toBe(403)
  })

  it.each([['GET', get], ['POST', post]] as const)('%s mit Geräte-Token (KDS, Einlass) → 403', async (_m, aufruf) => {
    const srv = await server()
    for (const typ of ['kds_geraet', 'einlass_geraet'] as const) {
      const token = srv.fastify.jwt.sign({
        sub: '20000000-0000-0000-0000-000000000001', mandantId: '10000000-0000-0000-0000-000000000001',
        rolle: 'admin', name: 'Gerät', berechtigungen: [], typ,
      })
      expect((await aufruf(srv, undefined, { authorization: `Bearer ${token}` })).statusCode, typ).toBe(403)
    }
  })

  it('auch ein Admin eines anderen Mandanten sieht dasselbe (es geht um den PC, nicht um einen Mandanten)', async () => {
    const srv = await server()
    const res = await get(srv, undefined, srv.authHeader({ mandantId: '99999999-0000-0000-0000-000000000009' }))
    expect(res.statusCode).toBe(200)
  })
})

describe('nicht eingerichtet (Standard jeder Bestandskasse)', () => {
  it('GET: aktiv false, alles andere leer', async () => {
    const srv = await server()
    const res = await get(srv)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(NICHT_EINGERICHTET)
  })

  it('POST /test: 409 mit Hinweis, kein Netzverkehr', async () => {
    const srv = await server()
    const res = await post(srv)
    expect(res.statusCode).toBe(409)
    expect(res.json().fehler).toContain('nicht eingerichtet')
  })

  it('falsch konfiguriert (http:// ohne Test-Schalter): aus — mit Grund, ohne Token', async () => {
    const srv = await server({ LEITSTAND_URL: 'http://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN })
    const res = await get(srv)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ...NICHT_EINGERICHTET, urlHost: 'leitstand.example.at', letzterFehler: 'LEITSTAND_URL muss mit https:// beginnen' })
    expect(res.body).not.toContain(TOKEN)
    expect((await post(srv)).statusCode).toBe(409)
  })

  it('nur das Token gesetzt: aus mit Grund', async () => {
    const srv = await server({ LEITSTAND_TOKEN: TOKEN })
    expect((await get(srv)).json()).toMatchObject({ aktiv: false, letzterFehler: 'LEITSTAND_URL fehlt' })
  })
})

describe('eingerichtet (gegen eine Attrappe des Leitstands)', () => {
  const konfig = (url: string) => ({ LEITSTAND_URL: url, LEITSTAND_TOKEN: TOKEN, LEITSTAND_INSECURE_HTTP: 'true' })

  it('GET zeigt nur den Hostnamen — weder Token noch Pfad noch Parameter der Adresse', async () => {
    const a = await attrappe(() => ({ status: 200, koerper: { ok: true } })); aufraeumen.push(a.schliessen)
    const srv = await server(konfig(a.url))
    const res = await get(srv)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ...NICHT_EINGERICHTET, aktiv: true, urlHost: '127.0.0.1', intervallSekunden: 60 })
    expect(res.body).not.toContain(TOKEN)
    expect(res.body).not.toContain('geheim')
    expect(res.body).not.toContain('api/v1')
  })

  it('POST /test sendet SOFORT eine Meldung nach dem Vertrag und liefert Status, Dauer und Hinweise', async () => {
    const a = await attrappe(() => ({ status: 200, koerper: { ok: true, intervallSekunden: 90, serverZeit: '2026-10-06T12:00:00.000Z', hinweise: ['Box „Gasthof Mayr" bekannt'] } }))
    aufraeumen.push(a.schliessen)
    const srv = await server(konfig(a.url))

    const res = await post(srv)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ ok: true, status: 200, hinweise: ['Box „Gasthof Mayr" bekannt'], fehler: null })
    expect(res.json().dauerMs).toBeGreaterThanOrEqual(0)
    expect(res.body).not.toContain(TOKEN)

    // …was die Attrappe bekam
    expect(a.anfragen).toHaveLength(1)
    const empfangen = a.anfragen[0]!
    expect(empfangen.headers.authorization).toBe(`Bearer ${TOKEN}`)
    const meldung = JSON.parse(empfangen.body)
    expect(LeitstandPayloadSchema.safeParse(meldung).success).toBe(true)
    expect(meldung).toMatchObject({ schema: 1, box: { version: expect.stringMatching(/^\d+\.\d+\.\d+/) }, db: { ok: false } })
    expect(empfangen.body).not.toContain(TOKEN)

    // Der Status danach: Zeitpunkt der letzten Meldung, vom Server vorgegebenes Intervall
    const st = (await get(srv)).json()
    expect(st.letzteErfolgreicheMeldungAm).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(st.letzterFehler).toBeNull()
    expect(st.intervallSekunden).toBe(90)
  })

  it('Fehlschlag des Leitstands (401): die Route antwortet 200 mit ok:false, Status 401 und Fehlertext', async () => {
    const a = await attrappe(() => ({ status: 401, koerper: { ok: false } })); aufraeumen.push(a.schliessen)
    const srv = await server(konfig(a.url))
    const res = await post(srv)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ ok: false, status: 401, hinweise: [] })
    expect(res.json().fehler).toContain('401')
    const st = (await get(srv)).json()
    expect(st.letzterFehler).toContain('401')
    expect(st.letzteErfolgreicheMeldungAm).toBeNull()
    expect(res.body + JSON.stringify(st)).not.toContain(TOKEN)
  })

  it('Leitstand nicht erreichbar: ok:false ohne Status', async () => {
    const a = await attrappe(() => ({ status: 200, koerper: { ok: true } }))
    const url = a.url
    await a.schliessen()
    const srv = await server(konfig(url))
    const res = await post(srv)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ ok: false, status: null, fehler: 'Verbindung abgelehnt' })
  })

  it('nach einer erfolgreichen Meldung ist der letzte Fehler wieder leer', async () => {
    const a = await attrappe((n) => n === 1 ? { status: 500, koerper: {} } : { status: 200, koerper: { ok: true } })
    aufraeumen.push(a.schliessen)
    const srv = await server(konfig(a.url))
    await post(srv)
    expect((await get(srv)).json().letzterFehler).toContain('500')
    await post(srv)
    expect((await get(srv)).json()).toMatchObject({ letzterFehler: null })
  })

  it('der Server startet den Heartbeat NICHT von selbst — ohne start() kein Netzverkehr', async () => {
    const a = await attrappe(() => ({ status: 200, koerper: { ok: true } })); aufraeumen.push(a.schliessen)
    const srv = await server(konfig(a.url), { leitstandTest: { ersteVerzoegerungMs: 20 } })
    await new Promise((r) => setTimeout(r, 250))
    expect(a.anfragen).toHaveLength(0)
    expect((await get(srv)).json().naechsterVersuchAm).toBeNull()
  })

  it('start() meldet automatisch; server.close() stoppt den Dienst (kein Timer bleibt hängen)', async () => {
    const a = await attrappe(() => ({ status: 200, koerper: { ok: true } })); aufraeumen.push(a.schliessen)
    const srv = await buildTestServer(keineDb, { config: konfig(a.url), leitstandTest: { ersteVerzoegerungMs: 30 } })
    srv.fastify.leitstand.start()
    expect((await get(srv)).json().naechsterVersuchAm).toMatch(/^\d{4}-/)
    for (let i = 0; i < 40 && a.anfragen.length === 0; i++) await new Promise((r) => setTimeout(r, 25))
    expect(a.anfragen.length).toBeGreaterThanOrEqual(1)
    expect(LeitstandPayloadSchema.safeParse(JSON.parse(a.anfragen[0]!.body)).success).toBe(true)

    await srv.close()
    const menge = a.anfragen.length
    await new Promise((r) => setTimeout(r, 200))
    expect(a.anfragen.length).toBe(menge)
    expect(srv.fastify.leitstand.status().naechsterVersuchAm).toBeNull()
  })
})

describe('kein Schreibweg', () => {
  it('PUT/PATCH/DELETE und GET auf /test → 404', async () => {
    const srv = await server()
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      for (const url of ['/api/system/leitstand', '/api/system/leitstand/test']) {
        const res = await srv.fastify.inject({ method, url, headers: srv.authHeader(), ...(method !== 'DELETE' && { payload: { url: 'https://x.at' } }) })
        expect(res.statusCode, `${method} ${url}`).toBe(404)
      }
    }
    expect((await get(srv, '/api/system/leitstand/test')).statusCode).toBe(404)
    expect((await post(srv, '/api/system/leitstand')).statusCode).toBe(404)
  })
})
