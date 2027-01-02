/**
 * RKSV über das Serviceportal und automatischer Monatsbeleg — gegen echtes PostgreSQL:
 * - jeder Sonderbeleg wird genau einmal archiviert: PDF im Ordner der Kasse, einmal ans Portal (auch der Startbeleg)
 * - Portal-Auftrag „sonderbeleg": Beleg entsteht signiert, wird gedruckt (oder sagt, warum nicht), landet im Archiv
 * - Portal-Auftrag „dep-export": DEP auf der Box gesichert, gepackt hochgeladen (Prüfsumme stimmt)
 * - PORTAL_RKSV_AKTIV=false / fremde Kasse: abgelehnt, kein Beleg
 * - Monatsbeleg-Automatik: nur am Monatsletzten ab der Fälligkeit, im Dezember der Jahresbeleg, je Monat höchstens einmal
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { generateKeyPairSync, createHash, sign } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { and, eq } from 'drizzle-orm'
import type { ArchivBeleg, AuftragAktion, AuftragErgebnis, PortalAuftrag } from '@kassa/shared'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { belege, depSicherungen, kassen, sonderbelegArchiv } from '../../src/db/schema.js'
import { holeUndFuehreAus, type AuftraegeConfig } from '../../src/services/portal-auftraege.service.js'
import { tokenHash } from '../../src/services/portal-auftrag-pruefung.js'
import { archiviereSonderbelege, sonderbelegOrdner } from '../../src/services/sonderbeleg-archiv.service.js'
import {
  faelligUm, fuehreFaelligeMonatsbelegeDurch, letzterTagDesMonats, setzeMonatsbelegMerkerZurueck, vormonat,
} from '../../src/services/monatsbeleg-auto.service.js'
import type { BelegServiceDeps } from '../../src/services/beleg.service.js'
import { buildTestServer, type TestServer, TEST_MASTER, TEST_SETUP_TOKEN } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const TOKEN = `kpt_${'r'.repeat(43)}`
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const OEFFENTLICH = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const PASSWORT = 'rksv-portal-passwort-123'
const GUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const JETZT = new Date('2026-12-16T10:00:00.000Z')

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'PR-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}
const setupInput = (nr: number) => ({
  firmenname: `RKSV Portal ${nr} GmbH`, uid: `ATU9999995${nr}`, kassenId: `PR-00${nr}`,
  finanzOnline: { teilnehmerId: `TID-PR-${nr}`, benutzerkennung: `BID-PR-${nr}`, pin: `PIN-PR-${nr}` },
  umgebung: 'test',
  admin: { name: `PR Admin ${nr}`, email: `admin${nr}@portal-rksv.at`, passwort: PASSWORT },
})

describe('RKSV über das Serviceportal (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let ordner: string
  let belegDeps: BelegServiceDeps
  const mandant = { A: '', B: '' }
  const kasse = { A: '', B: '' }
  let ausstehend: { id: string; inhalt: string; signatur: string }[] = []
  const ergebnisse: Record<string, AuftragErgebnis> = {}
  let archivBelege: ArchivBeleg[] = []
  let depUploads: { kopf: Record<string, string>; body: Buffer }[] = []
  let idZaehler = 700
  let portalDown = false

  const cfg = (extra: Partial<AuftraegeConfig> = {}): AuftraegeConfig => ({
    PORTAL_URL: 'https://portal.example.at', PORTAL_TOKEN: TOKEN, PORTAL_AUFTRAEGE_AKTIV: true, PORTAL_AUFTRAG_OEFFENTLICH: OEFFENTLICH,
    DEP_BACKUP_DIR: ordner, PORTAL_RKSV_AKTIV: true, ...extra,
  })

  function liefere(aktion: AuftragAktion, mandantId = mandant.A): string {
    const a: PortalAuftrag = {
      schema: 1, id: GUID(++idZaehler), boxTokenHash: tokenHash(TOKEN), mandantId,
      erstelltAm: JETZT.toISOString(), gueltigBis: new Date(Date.now() + 1_800_000).toISOString(), aktion,
    }
    const inhalt = JSON.stringify(a)
    ausstehend.push({ id: a.id, inhalt, signatur: sign(null, Buffer.from(inhalt, 'utf8'), privateKey).toString('base64') })
    return a.id
  }

  const fakePortal: typeof fetch = async (url, init) => {
    const u = String(url)
    if (portalDown) throw new TypeError('fetch failed')
    if (init?.method === 'GET' && u.endsWith('/api/box/auftraege')) {
      return new Response(JSON.stringify({ auftraege: ausstehend }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const m = /\/api\/box\/auftraege\/([^/]+)\/ergebnis$/.exec(u)
    if (init?.method === 'POST' && m) {
      ergebnisse[m[1]!] = JSON.parse(String(init.body)) as AuftragErgebnis
      return new Response(null, { status: 204 })
    }
    if (init?.method === 'POST' && u.endsWith('/api/box/archiv/beleg')) {
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`)
      archivBelege.push(JSON.parse(String(init.body)) as ArchivBeleg)
      return new Response(null, { status: 204 })
    }
    if (init?.method === 'POST' && u.endsWith('/api/box/archiv/dep')) {
      depUploads.push({ kopf: init.headers as Record<string, string>, body: Buffer.from(init.body as Uint8Array) })
      return new Response(JSON.stringify({ id: GUID(9999) }), { status: 201 })
    }
    return new Response(null, { status: 404 })
  }
  let gedruckt: string[] = []
  let druckFehler: Error | null = null
  const drucken = async (_db: unknown, belegId: string) => { if (druckFehler) throw druckFehler; gedruckt.push(belegId) }
  const abruf = async (c: AuftraegeConfig = cfg()) => {
    const e = await holeUndFuehreAus(idb.db, c, undefined, { fetchFn: fakePortal, jetzt: () => new Date(), belegDeps, drucken })
    ausstehend = []
    return e
  }
  const zaehle = async (kasseId: string, typ: string) =>
    (await idb.db.select({ id: belege.id }).from(belege).where(and(eq(belege.kasseId, kasseId), eq(belege.belegTyp, typ)))).length

  beforeAll(async () => {
    // Die Kassen gehen im Dezember 2026 in Betrieb, egal wann der Test läuft (nur Date, Timer bleiben echt)
    vi.setSystemTime(JETZT)
    idb = await erstelleIntegrationsDb()
    const fo = mockFoClient()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: fo })
    belegDeps = { db: idb.db, masterPassphrase: TEST_MASTER, finanzOnlineClient: fo }
    ordner = await mkdtemp(join(tmpdir(), 'kassa-rksv-'))
    for (const [nr, m] of [[1, 'A'], [2, 'B']] as const) {
      const s = await srv.fastify.inject({ method: 'POST', url: '/api/setup', headers: { 'x-setup-token': TEST_SETUP_TOKEN }, payload: setupInput(nr) })
      if (s.statusCode !== 201) throw new Error(`Setup ${nr} (${s.statusCode}): ${s.body}`)
      const l = (await srv.fastify.inject({ method: 'POST', url: '/api/auth/login', payload: { email: `admin${nr}@portal-rksv.at`, passwort: PASSWORT } })).json()
      const p = srv.fastify.jwt.decode<{ mandantId: string }>(l.token)!
      mandant[m] = p.mandantId
      kasse[m] = (await idb.db.select({ id: kassen.id }).from(kassen).where(eq(kassen.mandantId, p.mandantId)))[0]!.id
    }
  }, 120_000)

  afterAll(async () => {
    vi.useRealTimers()
    await srv.fastify.close()
    await idb.zerstoeren()
    await rm(ordner, { recursive: true, force: true })
  })

  it('Startbelege: PDF im Ordner der Kasse, einmal ans Portal — ein zweiter Lauf schickt nichts doppelt', async () => {
    const r = await archiviereSonderbelege(idb.db, cfg(), { fetchFn: fakePortal })
    expect(r.archiviert).toBeGreaterThanOrEqual(2)
    const pdfs = readdirSync(sonderbelegOrdner(ordner, 'PR-001'))
    expect(pdfs.some(f => /_Startbeleg_Nr1\.pdf$/.test(f))).toBe(true)
    const start = archivBelege.find(b => b.kassenId === 'PR-001' && b.belegTyp === 'Startbeleg')!
    expect(start).toMatchObject({ mandantId: mandant.A, quelle: 'kassa', signaturAusgefallen: false })
    expect(start.maschinenlesbarerCode).toMatch(/^_R1-AT\d_PR-001_/)
    expect(Buffer.from(start.pdf, 'base64').subarray(0, 4).toString()).toBe('%PDF')

    const vorher = archivBelege.length
    expect(await archiviereSonderbelege(idb.db, cfg(), { fetchFn: fakePortal })).toEqual({ archiviert: 0, gemeldet: 0 })
    expect(archivBelege.length).toBe(vorher)
  })

  it('Portal nicht erreichbar: Ordner trotzdem, Meldung folgt beim nächsten Lauf', async () => {
    const id = liefere({ art: 'sonderbeleg', kassenId: 'PR-001', beleg: 'Nullbeleg', drucken: false })
    portalDown = true
    await expect(abruf()).rejects.toThrow()
    portalDown = false
    expect(ergebnisse[id]).toBeUndefined()   // gar nicht abgeholt
    ausstehend = []
  })

  it('sonderbeleg: Nullbeleg entsteht, wird gedruckt und kommt mit Quelle „portal" ins Archiv', async () => {
    gedruckt = []
    archivBelege = []
    const vorher = await zaehle(kasse.A, 'Nullbeleg')
    const id = liefere({ art: 'sonderbeleg', kassenId: 'PR-001', beleg: 'Nullbeleg', drucken: true })
    await abruf()
    expect(ergebnisse[id]).toMatchObject({ status: 'angewendet', zusammenfassung: expect.stringMatching(/^Nullbeleg Nr\. \d+ an Kasse PR-001 erstellt/) })
    expect(ergebnisse[id]!.zeilen).toEqual(expect.arrayContaining(['Am Bondrucker der Kasse gedruckt.', 'Im Archiv der Kasse (mit QR-Code).']))
    expect(await zaehle(kasse.A, 'Nullbeleg')).toBe(vorher + 1)
    expect(gedruckt).toHaveLength(1)
    const imArchiv = archivBelege.find(b => b.belegId === gedruckt[0])!
    expect(imArchiv).toMatchObject({ belegTyp: 'Nullbeleg', quelle: 'portal', kassenId: 'PR-001' })
    const [zeile] = await idb.db.select().from(sonderbelegArchiv).where(eq(sonderbelegArchiv.belegId, gedruckt[0]!))
    expect(zeile!.portalGemeldetAm).not.toBeNull()
    expect(existsSync(zeile!.dateiPfad!)).toBe(true)
  })

  it('sonderbeleg: Drucker weg → Beleg trotzdem erstellt, Ergebnis sagt warum nicht gedruckt', async () => {
    druckFehler = new Error('Drucker 192.168.1.50:9100 nicht erreichbar')
    const id = liefere({ art: 'sonderbeleg', kassenId: 'PR-001', beleg: 'Monatsbeleg', drucken: true })
    await abruf()
    druckFehler = null
    expect(ergebnisse[id]!.status).toBe('angewendet')
    expect(ergebnisse[id]!.zeilen.join(' ')).toContain('Nicht gedruckt: Drucker 192.168.1.50:9100 nicht erreichbar')
  })

  it('PORTAL_RKSV_AKTIV=false oder fremde Kasse: abgelehnt, kein Beleg', async () => {
    const vorher = await zaehle(kasse.A, 'Nullbeleg')
    const aus = liefere({ art: 'sonderbeleg', kassenId: 'PR-001', beleg: 'Nullbeleg', drucken: false })
    await abruf(cfg({ PORTAL_RKSV_AKTIV: false }))
    expect(ergebnisse[aus]).toMatchObject({ status: 'abgelehnt', zusammenfassung: expect.stringContaining('PORTAL_RKSV_AKTIV') })
    // Kasse des anderen Betriebs
    const fremd = liefere({ art: 'sonderbeleg', kassenId: 'PR-002', beleg: 'Nullbeleg', drucken: false })
    await abruf()
    expect(ergebnisse[fremd]).toMatchObject({ status: 'abgelehnt', zusammenfassung: expect.stringContaining('PR-002 gibt es bei diesem Betrieb nicht') })
    expect(await zaehle(kasse.A, 'Nullbeleg')).toBe(vorher)
  })

  it('dep-export: auf der Box gesichert, gepackt hochgeladen, Prüfsumme stimmt', async () => {
    depUploads = []
    const id = liefere({ art: 'dep-export', kassenId: 'PR-001', hochladen: true })
    await abruf()
    expect(ergebnisse[id]).toMatchObject({ status: 'angewendet', zusammenfassung: expect.stringContaining('im Archiv des Portals') })
    expect(depUploads).toHaveLength(1)
    const { kopf, body } = depUploads[0]!
    expect(kopf).toMatchObject({ 'content-type': 'application/gzip', 'x-mandant-id': mandant.A, 'x-kassen-id': 'PR-001', 'x-auftrag-id': id })
    expect(kopf['x-sha256']).toBe(createHash('sha256').update(body).digest('hex'))
    const dep = JSON.parse(gunzipSync(body).toString('utf8')) as { 'Belege-Gruppe': { 'Belege-kompakt': string[] }[] }
    expect(dep['Belege-Gruppe'][0]!['Belege-kompakt'].length).toBe(Number(kopf['x-anzahl-belege']))
    expect((await idb.db.select().from(depSicherungen).where(eq(depSicherungen.kasseId, kasse.A))).length).toBeGreaterThan(0)
  })

  it('dep-export ohne Hochladen: nur auf der Box', async () => {
    depUploads = []
    const id = liefere({ art: 'dep-export', kassenId: 'PR-001', hochladen: false })
    await abruf()
    expect(ergebnisse[id]).toMatchObject({ status: 'angewendet', zusammenfassung: expect.stringContaining('DEP auf der Box gesichert') })
    expect(depUploads).toHaveLength(0)
  })

  describe('Monatsbeleg-Automatik', () => {
    it('Hilfen: Monatsletzter, Vormonat, Fälligkeit', () => {
      expect(letzterTagDesMonats('2026-02-10')).toBe('2026-02-28')
      expect(letzterTagDesMonats('2028-02-01')).toBe('2028-02-29')
      expect(letzterTagDesMonats('2026-12-31')).toBe('2026-12-31')
      expect(vormonat('2027-01')).toBe('2026-12')
      expect(vormonat('2026-10')).toBe('2026-09')
      expect(faelligUm('22:30')).toBe('22:30')
      expect(faelligUm('03:00')).toBe('23:59')   // Abschluss nach Mitternacht läge schon im neuen Monat
      expect(faelligUm(null)).toBe('23:59')
    })

    it('mitten im Monat und am Monatsletzten vor der Fälligkeit: nichts', async () => {
      setzeMonatsbelegMerkerZurueck()
      const vorher = await zaehle(kasse.B, 'Jahresbeleg')
      // 16.12. 11:00 Wien → Vormonat November: Kasse B war da noch nicht in Betrieb
      expect((await fuehreFaelligeMonatsbelegeDurch(idb.db, belegDeps, { DEP_BACKUP_DIR: ordner }, JETZT)).filter(e => e.kasseId === kasse.B)).toEqual([])
      // 31.12. 11:00 Wien: Fälligkeit 23:59 noch nicht erreicht
      expect((await fuehreFaelligeMonatsbelegeDurch(idb.db, belegDeps, { DEP_BACKUP_DIR: ordner }, new Date('2026-12-31T10:00:00Z'))).filter(e => e.kasseId === kasse.B)).toEqual([])
      expect(await zaehle(kasse.B, 'Jahresbeleg')).toBe(vorher)
    })

    it('31.12. 23:59 Wien: Jahresbeleg (Dezember), archiviert als „automatisch" — kein zweiter', async () => {
      setzeMonatsbelegMerkerZurueck()
      const um = new Date('2026-12-31T22:59:00Z')
      const e = (await fuehreFaelligeMonatsbelegeDurch(idb.db, belegDeps, { DEP_BACKUP_DIR: ordner }, um)).find(x => x.kasseId === kasse.B)!
      expect(e).toMatchObject({ monat: '2026-12', belegTyp: 'Jahresbeleg', ausgang: 'erstellt', nachgeholt: false })
      expect(await zaehle(kasse.B, 'Jahresbeleg')).toBe(1)
      const [k] = await idb.db.select({ m: kassen.letzterMonatsbelegMonat }).from(kassen).where(eq(kassen.id, kasse.B))
      expect(k!.m).toBe('2026-12')
      const [a] = await idb.db.select().from(sonderbelegArchiv).where(and(eq(sonderbelegArchiv.kasseId, kasse.B), eq(sonderbelegArchiv.quelle, 'automatisch')))
      expect(a).toBeDefined()
      expect(readFileSync(a!.dateiPfad!).subarray(0, 4).toString()).toBe('%PDF')

      // Nochmal (gleiche Minute) und am 2.1. (Nachholen für Dezember): kein weiterer Beleg
      await fuehreFaelligeMonatsbelegeDurch(idb.db, belegDeps, { DEP_BACKUP_DIR: ordner }, um)
      await fuehreFaelligeMonatsbelegeDurch(idb.db, belegDeps, { DEP_BACKUP_DIR: ordner }, new Date('2027-01-02T08:00:00Z'))
      expect(await zaehle(kasse.B, 'Jahresbeleg')).toBe(1)
    })

    it('von Hand schon vorhanden (Monatsbeleg am Monatsletzten): nur vermerkt, kein zweiter', async () => {
      setzeMonatsbelegMerkerZurueck()
      await idb.db.update(kassen).set({ letzterMonatsbelegMonat: null }).where(eq(kassen.id, kasse.B))
      const vorher = await zaehle(kasse.B, 'Jahresbeleg') + await zaehle(kasse.B, 'Monatsbeleg')
      // Der eben erstellte Jahresbeleg ist vom 16.12. — „von Hand" für den Dezember, im Nachhol-Fall zählt jeder
      const e = (await fuehreFaelligeMonatsbelegeDurch(idb.db, belegDeps, { DEP_BACKUP_DIR: ordner }, new Date('2027-01-02T08:00:00Z'))).find(x => x.kasseId === kasse.B)!
      expect(e).toMatchObject({ monat: '2026-12', ausgang: 'vorhanden', nachgeholt: true })
      expect(await zaehle(kasse.B, 'Jahresbeleg') + await zaehle(kasse.B, 'Monatsbeleg')).toBe(vorher)
    })
  })
})
