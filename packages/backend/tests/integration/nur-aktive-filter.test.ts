/**
 * Integrationstest: `nurAktive`-Filter der Stammdaten-Listen gegen echtes PostgreSQL.
 *
 * Regressions-Guard für den Query-Parser: `z.coerce.boolean()` machte aus dem
 * Query-String "false" den Wert true (Boolean("false") === true). Dadurch lieferte
 * `?nurAktive=false` nur aktive Einträge — deaktivierte Artikel und Warengruppen
 * waren im Backoffice unsichtbar und ließen sich nicht reaktivieren.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const ADMIN_EMAIL    = 'admin@nuraktive.at'
const ADMIN_PASSWORT = 'nuraktive-passwort-123'

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'ITEST-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}

const setupInput = {
  firmenname: 'Filterwirt GmbH',
  uid:        'ATU99999912',
  kassenId:   'FW-001',
  finanzOnline: { teilnehmerId: 'TID-FW', benutzerkennung: 'BID-FW', pin: 'PIN-FW' },
  umgebung: 'test',
  admin: { name: 'FW Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
}

interface Eintrag { id: string; aktiv: boolean }

describe('nurAktive-Filter (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let token = ''

  const auth = () => ({ authorization: `Bearer ${token}` })

  async function liste(url: string): Promise<Eintrag[]> {
    const res = await srv.fastify.inject({ method: 'GET', url, headers: auth() })
    if (res.statusCode !== 200) throw new Error(`GET ${url} (${res.statusCode}): ${res.body}`)
    return res.json() as Eintrag[]
  }
  const ids = (eintraege: Eintrag[]) => eintraege.map(e => e.id)

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: mockFoClient() })
    const setupRes = await srv.fastify.inject({ method: 'POST', url: '/api/setup', payload: setupInput })
    if (setupRes.statusCode !== 201) throw new Error(`Setup (${setupRes.statusCode}): ${setupRes.body}`)
    const login = (await srv.fastify.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
    })).json()
    token = login.token
  })

  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  describe('GET /api/artikel', () => {
    let aktivId = ''
    let deaktiviertId = ''

    beforeAll(async () => {
      for (const bezeichnung of ['Almdudler', 'Sommerspritzer']) {
        const res = await srv.fastify.inject({
          method: 'POST', url: '/api/artikel', headers: auth(),
          payload: { bezeichnung, preisBruttoCent: 390, mwstSatz: 'normal' },
        })
        if (res.statusCode !== 201) throw new Error(`Artikel ${bezeichnung} (${res.statusCode}): ${res.body}`)
        if (bezeichnung === 'Almdudler') aktivId = res.json().id
        else deaktiviertId = res.json().id
      }
      const del = await srv.fastify.inject({ method: 'DELETE', url: `/api/artikel/${deaktiviertId}`, headers: auth() })
      if (del.statusCode !== 200) throw new Error(`Deaktivieren (${del.statusCode}): ${del.body}`)
    })

    it('?nurAktive=false findet den deaktivierten Artikel, ?nurAktive=true nicht', async () => {
      const alle = await liste('/api/artikel?nurAktive=false')
      expect(ids(alle)).toEqual(expect.arrayContaining([aktivId, deaktiviertId]))
      expect(alle.find(a => a.id === deaktiviertId)?.aktiv).toBe(false)

      const aktive = ids(await liste('/api/artikel?nurAktive=true'))
      expect(aktive).toContain(aktivId)
      expect(aktive).not.toContain(deaktiviertId)
    })

    it('ohne Parameter bleibt der Standard „nur aktive"', async () => {
      const standard = ids(await liste('/api/artikel'))
      expect(standard).toContain(aktivId)
      expect(standard).not.toContain(deaktiviertId)
    })

    it('ungültiger Wert → 400 statt stiller Umdeutung', async () => {
      const res = await srv.fastify.inject({ method: 'GET', url: '/api/artikel?nurAktive=nein', headers: auth() })
      expect(res.statusCode).toBe(400)
    })

    it('reaktivierter Artikel erscheint wieder unter ?nurAktive=true', async () => {
      const put = await srv.fastify.inject({
        method: 'PUT', url: `/api/artikel/${deaktiviertId}`, headers: auth(), payload: { aktiv: true },
      })
      expect(put.statusCode).toBe(200)
      expect(ids(await liste('/api/artikel?nurAktive=true'))).toContain(deaktiviertId)
    })
  })

  describe('GET /api/kategorien', () => {
    let aktivId = ''
    let deaktiviertId = ''

    beforeAll(async () => {
      for (const name of ['Alkoholfrei', 'Sommerkarte']) {
        const res = await srv.fastify.inject({
          method: 'POST', url: '/api/kategorien', headers: auth(),
          payload: { name, farbe: 'blau', reihenfolge: 0 },
        })
        if (res.statusCode !== 201) throw new Error(`Warengruppe ${name} (${res.statusCode}): ${res.body}`)
        if (name === 'Alkoholfrei') aktivId = res.json().id
        else deaktiviertId = res.json().id
      }
      const del = await srv.fastify.inject({ method: 'DELETE', url: `/api/kategorien/${deaktiviertId}`, headers: auth() })
      if (del.statusCode !== 200) throw new Error(`Deaktivieren (${del.statusCode}): ${del.body}`)
    })

    it('?nurAktive=false findet die deaktivierte Warengruppe, ?nurAktive=true nicht', async () => {
      const alle = await liste('/api/kategorien?nurAktive=false')
      expect(ids(alle)).toEqual(expect.arrayContaining([aktivId, deaktiviertId]))
      expect(alle.find(k => k.id === deaktiviertId)?.aktiv).toBe(false)

      const aktive = ids(await liste('/api/kategorien?nurAktive=true'))
      expect(aktive).toContain(aktivId)
      expect(aktive).not.toContain(deaktiviertId)
    })

    it('ohne Parameter bleibt der Standard „alle"', async () => {
      expect(ids(await liste('/api/kategorien'))).toEqual(expect.arrayContaining([aktivId, deaktiviertId]))
    })

    it('ungültiger Wert → 400 statt stiller Umdeutung', async () => {
      const res = await srv.fastify.inject({ method: 'GET', url: '/api/kategorien?nurAktive=1', headers: auth() })
      expect(res.statusCode).toBe(400)
    })

    it('reaktivierte Warengruppe erscheint wieder unter ?nurAktive=true', async () => {
      const put = await srv.fastify.inject({
        method: 'PUT', url: `/api/kategorien/${deaktiviertId}`, headers: auth(), payload: { aktiv: true },
      })
      expect(put.statusCode).toBe(200)
      expect(ids(await liste('/api/kategorien?nurAktive=true'))).toContain(deaktiviertId)
    })
  })
})
