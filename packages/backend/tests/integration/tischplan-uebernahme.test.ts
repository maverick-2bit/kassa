/**
 * Integrationstest: Tischplan-Assistent — Übernahme eines ganzen Bereichs.
 *
 * Geprüft: atomare Anlage (Bereich + alle Elemente), Bühne/Bar als eigene Art,
 * Ersetzen eines bestehenden Bereichs, kassenweit eindeutige Tischnummern (409,
 * nichts angelegt), Rechte (nur Admin) und dass Bühne/Bar in der Reservierung
 * nicht als Tisch auftauchen.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { erzeugeTischplan, TISCHPLAN_ASSISTENT_STANDARD } from '@kassa/shared'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'
import { mandantLogo, mandanten, tischplanBereiche, tischplanElemente } from '../../src/db/schema.js'

const ADMIN_EMAIL    = 'admin@tischplan-uebernahme.at'
const ADMIN_PASSWORT = 'tischplan-uebernahme-passwort-123'

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen: vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:    vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'TU-PW' }),
  } as unknown as FinanzOnlineClient
}

describe('Tischplan-Übernahme (Integration)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let token: string
  let kasseId: string
  let mandantId: string

  const auth = () => ({ authorization: `Bearer ${token}` })
  const uebernehmen = (payload: Record<string, unknown>, headers = auth()) =>
    srv.fastify.inject({ method: 'POST', url: '/api/tischplan/uebernahme', headers, payload })

  const saal = () => erzeugeTischplan(TISCHPLAN_ASSISTENT_STANDARD).elemente

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: mockFoClient() })

    const setupRes = await srv.fastify.inject({
      method: 'POST', url: '/api/setup',
      payload: {
        firmenname: 'Tischplan GmbH',
        uid:        'ATU99999913',
        kassenId:   'TU-001',
        finanzOnline: { teilnehmerId: 'TID-TU', benutzerkennung: 'BID-TU', pin: 'PIN-TU' },
        umgebung: 'test',
        admin: { name: 'TU Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (setupRes.statusCode !== 201) throw new Error(`Setup fehlgeschlagen: ${setupRes.body}`)

    const login = (await srv.fastify.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
    })).json()
    token     = login.token
    kasseId   = login.kassen[0].id
    mandantId = login.mandant.id
  })

  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  let saalId: string

  it('legt Bereich mit 66 Tischen + Bühne + Bar in einem Schritt an', async () => {
    const res = await uebernehmen({ kasseId, name: 'Saal', elemente: saal() })
    expect(res.statusCode).toBe(201)
    const b = res.json()
    saalId = b.id
    expect(b.name).toBe('Saal')
    expect(b.elemente).toHaveLength(68)
    expect(b.elemente.filter((e: { art: string }) => e.art === 'tisch')).toHaveLength(66)
    expect(b.elemente.find((e: { art: string }) => e.art === 'buehne').bezeichnung).toBe('Bühne')

    // GET liefert die Art mit
    const liste = (await srv.fastify.inject({
      method: 'GET', url: `/api/tischplan/bereiche?kasseId=${kasseId}`, headers: auth(),
    })).json()
    const bar = liste[0].elemente.find((e: { art: string }) => e.art === 'bar')
    expect(bar.farbe).toBe('orange')
  })

  it('Bühne/Bar sind in der Reservierung keine Tische', async () => {
    await idb.db.update(mandanten).set({ modulReservierungenAktiv: true }).where(eq(mandanten.id, mandantId))
    const res = await srv.fastify.inject({
      method: 'GET', headers: auth(),
      url: `/api/reservierungen/tische?kasseId=${kasseId}&datum=2026-12-01&zeitVon=18:00`,
    })
    expect(res.statusCode).toBe(200)
    const namen = res.json().map((t: { bezeichnung: string }) => t.bezeichnung)
    expect(namen).toHaveLength(66)
    expect(namen).not.toContain('Bühne')
    expect(namen).not.toContain('Bar')

    // Direkt an die Bühne reservieren geht auch nicht
    const [buehne] = await idb.db.select().from(tischplanElemente)
      .where(eq(tischplanElemente.art, 'buehne'))
    const r = await srv.fastify.inject({
      method: 'POST', url: '/api/reservierungen', headers: auth(),
      payload: { kasseId, datum: '2026-12-01', zeitVon: '18:00', dauer: 120, personenAnzahl: 2, name: 'X', tischId: buehne!.id },
    })
    expect(r.statusCode).toBe(404)
  })

  it('Tischnummer aus anderem Bereich → 409, nichts angelegt', async () => {
    const vorherB = (await idb.db.select().from(tischplanBereiche)).length
    const vorherE = (await idb.db.select().from(tischplanElemente)).length
    const res = await uebernehmen({
      kasseId, name: 'Terrasse',
      elemente: [
        { bezeichnung: 'T100', x: 5, y: 5, breite: 5, hoehe: 5 },
        { bezeichnung: '11',   x: 15, y: 5, breite: 5, hoehe: 5 },
      ],
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().fehler).toContain('11')
    expect((await idb.db.select().from(tischplanBereiche)).length).toBe(vorherB)
    expect((await idb.db.select().from(tischplanElemente)).length).toBe(vorherE)
  })

  it('doppelte Nummer innerhalb der Übernahme → 400', async () => {
    const el = { bezeichnung: 'D1', x: 5, y: 5, breite: 5, hoehe: 5 }
    const res = await uebernehmen({ kasseId, name: 'Doppelt', elemente: [el, el] })
    expect(res.statusCode).toBe(400)
  })

  it('Bühne/Bar dürfen gleich heißen wie in anderen Bereichen', async () => {
    const res = await uebernehmen({
      kasseId, name: 'Garten',
      elemente: [
        { bezeichnung: 'Bar', art: 'bar', x: 5, y: 5, breite: 30, hoehe: 8 },
        { bezeichnung: 'G1',  x: 5, y: 30, breite: 5, hoehe: 5 },
      ],
    })
    expect(res.statusCode).toBe(201)
  })

  it('Ersetzen: Elemente des Bereichs werden ausgetauscht, eigene Nummern kollidieren nicht', async () => {
    const neu = saal().filter((e) => e.art === 'tisch').slice(0, 5)   // Nummern-Reihenfolge: 11 … 15
    const res = await uebernehmen({ kasseId, name: 'Saal klein', ersetzeBereichId: saalId, elemente: neu })
    expect(res.statusCode).toBe(201)
    expect(res.json().id).toBe(saalId)

    const elemente = await idb.db.select().from(tischplanElemente)
      .where(eq(tischplanElemente.bereichId, saalId))
    expect(elemente.map((e) => e.bezeichnung).sort()).toEqual(['11', '12', '13', '14', '15'])
    const [b] = await idb.db.select().from(tischplanBereiche).where(eq(tischplanBereiche.id, saalId))
    expect(b!.name).toBe('Saal klein')
  })

  it('fremder/unbekannter Bereich beim Ersetzen → 404', async () => {
    const res = await uebernehmen({
      kasseId, name: 'X', ersetzeBereichId: '00000000-0000-4000-8000-000000000099',
      elemente: [{ bezeichnung: 'Z1', x: 5, y: 5, breite: 5, hoehe: 5 }],
    })
    expect(res.statusCode).toBe(404)
  })

  describe('Logo (gedruckter Tischplan)', () => {
    // 1×1-PNG
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const logo = (method: 'GET' | 'PUT' | 'DELETE', payload?: Record<string, unknown>) =>
      srv.fastify.inject({ method, url: '/api/tischplan/logo', headers: auth(), ...(payload ? { payload } : {}) })

    it('anfangs keins, speichern, lesen, ersetzen, löschen', async () => {
      expect((await logo('GET')).json()).toEqual({ logo: null })

      expect((await logo('PUT', { daten: PNG, verhaeltnis: 2.5 })).statusCode).toBe(204)
      expect((await logo('GET')).json()).toEqual({ logo: { daten: PNG, verhaeltnis: 2.5 } })

      expect((await logo('PUT', { daten: PNG, verhaeltnis: 1 })).statusCode).toBe(204)
      expect((await logo('GET')).json().logo.verhaeltnis).toBe(1)
      expect((await idb.db.select().from(mandantLogo)).length).toBe(1)   // eine Zeile je Mandant

      expect((await logo('DELETE')).statusCode).toBe(204)
      expect((await logo('GET')).json()).toEqual({ logo: null })
    })

    it('nur PNG/JPEG als Data-URL, sonst 400', async () => {
      for (const daten of ['https://example.com/logo.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGgxPg==']) {
        expect((await logo('PUT', { daten, verhaeltnis: 1 })).statusCode).toBe(400)
      }
      expect((await logo('PUT', { daten: PNG, verhaeltnis: 0 })).statusCode).toBe(400)
    })
  })

  it('ohne Anmeldung → 401', async () => {
    const res = await uebernehmen({ kasseId, name: 'X', elemente: [] }, {} as ReturnType<typeof auth>)
    expect(res.statusCode).toBe(401)
  })
})
