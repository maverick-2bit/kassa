/**
 * Zugänge über das Serviceportal (PORTAL_BENUTZER_AKTIV) gegen echtes PostgreSQL:
 * - die Meldung enthält Benutzer und Geräte nur mit dem Schalter, nie Hashes oder PINs
 * - „Passwort setzen" (nur als bcrypt-Hash), mit und ohne Änderungspflicht
 * - Geräte-Code hinterlegen und einlösen
 * - ohne Schalter, fremder Betrieb, PIN-Konto, ohne Mailversand: abgelehnt bzw. fehlgeschlagen, nichts geändert
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { generateKeyPairSync, sign } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { AuftragAktion, AuftragErgebnis, PortalAuftrag } from '@kassa/shared'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { appGeraete, geraeteCodes, users } from '../../src/db/schema.js'
import { hashPassword } from '../../src/services/auth.service.js'
import { GeraeteFreigabe } from '../../src/services/geraete-freigabe.service.js'
import { baueMeldung } from '../../src/services/portal-melder.service.js'
import { holeUndFuehreAus, type AuftraegeConfig } from '../../src/services/portal-auftraege.service.js'
import { tokenHash } from '../../src/services/portal-auftrag-pruefung.js'
import { buildTestServer, type TestServer, TEST_SETUP_TOKEN } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const TOKEN = `kpt_${'z'.repeat(43)}`
const JWT = 'zugaenge-test-jwt-secret-mit-genug-laenge-0123456789'
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const OEFFENTLICH = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const basisConfig: AuftraegeConfig = {
  PORTAL_URL: 'https://portal.example.at', PORTAL_TOKEN: TOKEN, PORTAL_AUFTRAEGE_AKTIV: true, PORTAL_AUFTRAG_OEFFENTLICH: OEFFENTLICH,
  JWT_SECRET: JWT,
}
const an: AuftraegeConfig = { ...basisConfig, PORTAL_BENUTZER_AKTIV: true, GERAETE_FREIGABE: true }
const PASSWORT = 'zugaenge-passwort-123'

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'PZ-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}
const setupInput = (nr: number) => ({
  firmenname: `Zugang ${nr} GmbH`, uid: `ATU9999996${nr}`, kassenId: `PZ-00${nr}`,
  finanzOnline: { teilnehmerId: `TID-PZ-${nr}`, benutzerkennung: `BID-PZ-${nr}`, pin: `PIN-PZ-${nr}` },
  umgebung: 'test',
  admin: { name: `PZ Admin ${nr}`, email: `admin${nr}@portal-zugaenge.at`, passwort: PASSWORT },
})
const GUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const JETZT = new Date('2026-12-16T10:00:00.000Z')

describe('Zugänge über das Serviceportal (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  const mandant = { A: '', B: '' }
  const admin = { A: '', B: '' }
  let ausstehend: { id: string; inhalt: string; signatur: string }[] = []
  let ergebnisse: Record<string, AuftragErgebnis> = {}
  let idZaehler = 500

  function liefere(aktion: AuftragAktion, mandantId = mandant.A): string {
    const a: PortalAuftrag = {
      schema: 1, id: GUID(++idZaehler), boxTokenHash: tokenHash(TOKEN), mandantId,
      erstelltAm: JETZT.toISOString(), gueltigBis: new Date(JETZT.getTime() + 1_800_000).toISOString(), aktion,
    }
    const inhalt = JSON.stringify(a)
    ausstehend.push({ id: a.id, inhalt, signatur: sign(null, Buffer.from(inhalt, 'utf8'), privateKey).toString('base64') })
    return a.id
  }
  const fakePortal: typeof fetch = async (url, init) => {
    const u = String(url)
    if (init?.method === 'GET' && u.endsWith('/api/box/auftraege')) {
      return new Response(JSON.stringify({ auftraege: ausstehend }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const m = /\/api\/box\/auftraege\/([^/]+)\/ergebnis$/.exec(u)
    if (init?.method === 'POST' && m) {
      ergebnisse[m[1]!] = JSON.parse(String(init.body)) as AuftragErgebnis
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 404 })
  }
  const abruf = async (cfg: AuftraegeConfig = an) => {
    const e = await holeUndFuehreAus(idb.db, cfg, undefined, { fetchFn: fakePortal, jetzt: () => JETZT })
    ausstehend = []
    return e
  }
  const login = (email: string, passwort: string) =>
    srv.fastify.inject({ method: 'POST', url: '/api/auth/login', payload: { email, passwort } })
  const hashVon = async (id: string) => (await idb.db.select({ h: users.passwordHash }).from(users).where(eq(users.id, id)))[0]!.h

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: mockFoClient() })
    for (const [nr, m] of [[1, 'A'], [2, 'B']] as const) {
      const s = await srv.fastify.inject({ method: 'POST', url: '/api/setup', headers: { 'x-setup-token': TEST_SETUP_TOKEN }, payload: setupInput(nr) })
      if (s.statusCode !== 201) throw new Error(`Setup ${nr} (${s.statusCode}): ${s.body}`)
      const l = (await login(`admin${nr}@portal-zugaenge.at`, PASSWORT)).json()
      const p = srv.fastify.jwt.decode<{ mandantId: string; sub: string }>(l.token)!
      mandant[m] = p.mandantId
      admin[m] = p.sub
    }
    // PIN-Konto (Eventpersonal): Platzhalter-Adresse, kein Passwort, das das Portal setzen dürfte
    await idb.db.insert(users).values({
      mandantId: mandant.A, name: 'Aushilfe Pin', email: `pin-${GUID(1)}@pin.kellner.lokal`, passwordHash: await hashPassword('x'.repeat(20)),
      pinHash: await hashPassword('1234'), rolle: 'kellner', berechtigungen: [],
    })
  }, 120_000)

  afterAll(async () => { await srv.fastify.close(); await idb.zerstoeren() })

  it('Meldung: ohne Schalter keine Benutzer; mit Schalter Namen, Adressen, Rolle — nie Hashes, PIN-Konten ohne Adresse', async () => {
    const portal = { PORTAL_URL: 'https://p', PORTAL_TOKEN: TOKEN, PORTAL_INTERVALL_SEKUNDEN: 60 }
    const ohne = await baueMeldung(idb.db, portal, [], new Date())
    expect(ohne.betriebe.every(b => b.benutzer === undefined && b.geraete === undefined)).toBe(true)

    const mit = await baueMeldung(idb.db, { ...portal, PORTAL_BENUTZER_AKTIV: true, GERAETE_FREIGABE: true }, [], new Date())
    const a = mit.betriebe.find(b => b.id === mandant.A)!
    expect(a.geraeteFreigabe).toBe(true)
    expect(a.geraete).toEqual([])
    const adm = a.benutzer!.find(u => u.id === admin.A)!
    expect(adm).toMatchObject({ email: 'admin1@portal-zugaenge.at', rolle: 'admin', aktiv: true, betreiber: true, vorlaeufig: false })
    expect(adm.letzteAnmeldung).not.toBeNull()
    expect(a.benutzer!.find(u => u.name === 'Aushilfe Pin')).toMatchObject({ email: null, hatPin: true })
    // Kein Benutzer von B bei A
    expect(a.benutzer!.some(u => u.id === admin.B)).toBe(false)
    expect(JSON.stringify(mit)).not.toMatch(/\$2[aby]\$|pin\.kellner\.lokal/)
  })

  it('ohne PORTAL_BENUTZER_AKTIV: abgelehnt, Passwort unverändert', async () => {
    const vorher = await hashVon(admin.A)
    const id = liefere({ art: 'passwort-vorlaeufig', userId: admin.A, passwortHash: await hashPassword('egal-egal-egal'), pflicht: true })
    await abruf(basisConfig)
    expect(ergebnisse[id]).toMatchObject({ status: 'abgelehnt', zusammenfassung: expect.stringContaining('PORTAL_BENUTZER_AKTIV') })
    expect(await hashVon(admin.A)).toBe(vorher)
  })

  it('Passwort setzen mit Pflicht: altes gilt nicht mehr, neues meldet an und verlangt eine Änderung', async () => {
    const id = liefere({ art: 'passwort-vorlaeufig', userId: admin.A, passwortHash: await hashPassword('Vorl-aeufig-123'), pflicht: true })
    await abruf()
    expect(ergebnisse[id]).toMatchObject({ status: 'angewendet', zusammenfassung: expect.stringContaining('Vorläufiges Passwort') })
    expect((await login('admin1@portal-zugaenge.at', PASSWORT)).statusCode).toBe(401)
    const neu = await login('admin1@portal-zugaenge.at', 'Vorl-aeufig-123')
    expect(neu.statusCode).toBe(200)
    expect(neu.json().user.passwortAendern).toBe(true)
  })

  it('Passwort setzen ohne Pflicht: neues gilt sofort ohne Änderungszwang', async () => {
    const id = liefere({ art: 'passwort-vorlaeufig', userId: admin.A, passwortHash: await hashPassword(PASSWORT), pflicht: false })
    await abruf()
    expect(ergebnisse[id]!.status).toBe('angewendet')
    const l = await login('admin1@portal-zugaenge.at', PASSWORT)
    expect(l.statusCode).toBe(200)
    expect(l.json().user.passwortAendern).toBe(false)
  })

  it('fremder Betrieb und PIN-Konto: abgelehnt, nichts geändert', async () => {
    const vorherB = await hashVon(admin.B)
    const fremd = liefere({ art: 'passwort-vorlaeufig', userId: admin.B, passwortHash: await hashPassword('fremd-fremd-1'), pflicht: true })
    const [pin] = await idb.db.select({ id: users.id }).from(users).where(eq(users.name, 'Aushilfe Pin'))
    const pinAuftrag = liefere({ art: 'passwort-vorlaeufig', userId: pin!.id, passwortHash: await hashPassword('pin-pin-pin-1'), pflicht: true })
    await abruf()
    expect(ergebnisse[fremd]!.status).toBe('abgelehnt')
    expect(ergebnisse[pinAuftrag]!.status).toBe('abgelehnt')
    expect(await hashVon(admin.B)).toBe(vorherB)
  })

  it('Passwort-Link ohne Mailversand: fehlgeschlagen mit Hinweis', async () => {
    const id = liefere({ art: 'passwort-link', userId: admin.A })
    await abruf()
    expect(ergebnisse[id]).toMatchObject({ status: 'fehlgeschlagen', zusammenfassung: expect.stringContaining('Mails') })
  })

  it('Geräte-Code: ohne Gerätefreigabe abgelehnt; mit ihr hinterlegt und genau einmal einlösbar', async () => {
    const aus = liefere({ art: 'geraete-code', code: '135790', name: 'Laptop Chef' })
    await abruf({ ...an, GERAETE_FREIGABE: false })
    expect(ergebnisse[aus]!.status).toBe('abgelehnt')
    expect(await idb.db.select().from(geraeteCodes).where(eq(geraeteCodes.mandantId, mandant.A))).toHaveLength(0)

    const id = liefere({ art: 'geraete-code', code: '246801', name: 'Laptop Chef' })
    await abruf()
    expect(ergebnisse[id]).toMatchObject({ status: 'angewendet', zusammenfassung: expect.stringContaining('gültig bis') })
    expect(JSON.stringify(ergebnisse[id])).not.toContain('246801')

    const freigabe = new GeraeteFreigabe({ db: idb.db, aktiv: true, jwtSecret: JWT })
    const e = await freigabe.einloesen('246801', 'app')
    expect(e).toMatchObject({ ok: true, mandantId: mandant.A })
    expect((await freigabe.einloesen('246801', 'app')).ok).toBe(false)
    const [g] = await idb.db.select().from(appGeraete).where(eq(appGeraete.mandantId, mandant.A))
    expect(g!.name).toBe('Laptop Chef')
  })
})
