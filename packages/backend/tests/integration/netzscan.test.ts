/**
 * Netzscan in den Kassa-Einstellungen (Integration, echtes PostgreSQL): Vorschlag aus den bekannten Druckern, Scan nur
 * für Administratoren, Grenzen der Bereiche, Audit-Log. Das LAN ist nachgebaut — kein echtes Netz.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import type { NetzScanErgebnis } from '@kassa/shared'
import { auditLogs } from '../../src/db/schema.js'
import type { ScanWerkzeuge } from '../../src/services/netzscan/netzscan.service.js'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const ADMIN_EMAIL    = 'admin@netzscan.at'
const ADMIN_PASSWORT = 'netzscan-passwort-123'

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'NS-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}

const setupInput = {
  firmenname: 'Netzscan GmbH', uid: 'ATU99999907', kassenId: 'NS-001',
  finanzOnline: { teilnehmerId: 'T', benutzerkennung: 'B', pin: 'P' }, umgebung: 'test',
  admin: { name: 'NS Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
}

describe('Netzscan in den Einstellungen (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let token = ''
  let mandantId = ''
  let verbindungen = 0
  const lan: ScanWerkzeuge = {
    verbinde: async (ip, port) => { verbindungen++; return ip === '10.20.30.40' && (port === 9100 || port === 80) },
    snmp:     async () => ({ beschreibung: 'Bixolon SRP-350III', name: 'Kueche' }),
  }
  const auth = () => ({ authorization: `Bearer ${token}` })

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, {
      finanzOnlineClient: mockFoClient(),
      netzscan: { werkzeuge: lan, eigeneAdressen: async () => ['172.20.5.9'] },
    })
    const s = await srv.fastify.inject({ method: 'POST', url: '/api/setup', payload: setupInput })
    if (s.statusCode !== 201) throw new Error(`Setup (${s.statusCode}): ${s.body}`)
    token = (await srv.fastify.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
    })).json().token
    mandantId = srv.fastify.jwt.decode<{ mandantId: string }>(token)!.mandantId
  }, 120_000)

  afterAll(async () => { await srv.fastify.close(); await idb.zerstoeren() })

  it('Vorschlag: /24 der bekannten Drucker zuerst, dann die Adresse der Kassa', async () => {
    const leer = await srv.fastify.inject({ method: 'GET', url: '/api/netzscan/vorschlag', headers: auth() })
    expect(leer.json()).toEqual({ bereiche: ['172.20.5.0/24'] })

    const d = await srv.fastify.inject({
      method: 'POST', url: '/api/bonierdrucker', headers: auth(), payload: { name: 'Küche', ip: '10.20.30.99', port: 9100 },
    })
    expect(d.statusCode).toBe(201)
    const r = await srv.fastify.inject({ method: 'GET', url: '/api/netzscan/vorschlag', headers: auth() })
    expect(r.json()).toEqual({ bereiche: ['10.20.30.0/24', '172.20.5.0/24'] })
  })

  it('Scan: findet den Drucker samt Modell und schreibt Bereiche und Anzahl ins Audit-Log', async () => {
    const r = await srv.fastify.inject({ method: 'POST', url: '/api/netzscan', headers: auth(), payload: { bereiche: ['10.20.30.0/24'] } })
    expect(r.statusCode).toBe(200)
    const e = r.json<NetzScanErgebnis>()
    expect(e.bereiche).toEqual(['10.20.30.0/24'])
    expect(e.adressen).toBe(254)
    expect(e.geraete).toEqual([{ ip: '10.20.30.40', ports: [80, 9100], drucker: true, modell: 'Bixolon SRP-350III', name: 'Kueche' }])

    const [audit] = await idb.db.select().from(auditLogs).where(and(eq(auditLogs.aktion, 'netzscan.lokal'), eq(auditLogs.mandantId, mandantId)))
    expect(audit!.details).toEqual({ bereiche: ['10.20.30.0/24'], geraete: 1, drucker: 1 })
  })

  it('unerlaubte Bereiche: 400, keine Verbindung', async () => {
    verbindungen = 0
    for (const bereiche of [[], ['192.168.0.0/16'], ['8.8.8.0/24'], ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24', '10.0.4.0/24']]) {
      const r = await srv.fastify.inject({ method: 'POST', url: '/api/netzscan', headers: auth(), payload: { bereiche } })
      expect(r.statusCode).toBe(400)
      expect(r.json().fehler).toEqual(expect.any(String))
    }
    expect(verbindungen).toBe(0)
  })

  it('nur Administratoren', async () => {
    const kellner = srv.authHeader({ rolle: 'kellner', mandantId })
    const scan = await srv.fastify.inject({ method: 'POST', url: '/api/netzscan', headers: kellner, payload: { bereiche: ['10.20.30.0/24'] } })
    expect(scan.statusCode).toBe(403)
    const vorschlag = await srv.fastify.inject({ method: 'GET', url: '/api/netzscan/vorschlag', headers: kellner })
    expect(vorschlag.statusCode).toBe(403)
    const ohne = await srv.fastify.inject({ method: 'POST', url: '/api/netzscan', payload: { bereiche: ['10.20.30.0/24'] } })
    expect(ohne.statusCode).toBe(401)
  })
})
