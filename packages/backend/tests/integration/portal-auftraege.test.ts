/**
 * Integrationstest der Aufträge vom Serviceportal gegen echtes PostgreSQL.
 *
 * Zwei Mandanten auf einer Box: A (Ziel der Aufträge) und B (Unbeteiligter, muss unberührt bleiben). Das Portal ist ein
 * Fake (fetch), der signierte Aufträge ausliefert und Ergebnisse annimmt — so läuft der echte Weg: abholen → prüfen →
 * ausführen → Audit → zurückmelden.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { generateKeyPairSync, sign } from 'node:crypto'
import { and, count, desc, eq } from 'drizzle-orm'
import type { AuftragAktion, AuftragErgebnis, PortalAuftrag } from '@kassa/shared'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { artikel, auditLogs, bonierdrucker, kassen, kategorien, portalAuftraegeErledigt } from '../../src/db/schema.js'
import { holeUndFuehreAus, type AuftraegeConfig } from '../../src/services/portal-auftraege.service.js'
import { tokenHash } from '../../src/services/portal-auftrag-pruefung.js'
import type { ScanWerkzeuge } from '../../src/services/netzscan/netzscan.service.js'
import { buildTestServer, type TestServer, TEST_SETUP_TOKEN } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const TOKEN = `kpt_${'k'.repeat(43)}`
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const OEFFENTLICH = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const config: AuftraegeConfig = { PORTAL_URL: 'https://portal.example.at', PORTAL_TOKEN: TOKEN, PORTAL_AUFTRAEGE_AKTIV: true, PORTAL_AUFTRAG_OEFFENTLICH: OEFFENTLICH }

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'PA-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}
const setupInput = (nr: number) => ({
  firmenname: `Auftrag ${nr} GmbH`, uid: `ATU9999995${nr}`, kassenId: `PA-00${nr}`,
  finanzOnline: { teilnehmerId: `TID-PA-${nr}`, benutzerkennung: `BID-PA-${nr}`, pin: `PIN-PA-${nr}` },
  umgebung: 'test',
  admin: { name: `PA Admin ${nr}`, email: `admin${nr}@portal-auftraege.at`, passwort: 'portal-auftraege-passwort-123' },
})

const GUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const JETZT = new Date('2026-12-02T10:00:00.000Z')
const layout = {
  gruppen: [{ name: 'Getränke', farbe: '#2563eb', artikel: [
    { name: 'Bier 0,5l', preisCent: 420, mwst: 0.2, slot: 1 },
    { name: 'Cola 0,33l', preisCent: 320, mwst: 0.2, slot: 2 },
  ], untergruppen: [] }],
  favoriten: [],
}

describe('Aufträge vom Serviceportal (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  const mandant = { A: '', B: '' }
  let ausstehend: { id: string; inhalt: string; signatur: string }[] = []
  let ergebnisse: Record<string, AuftragErgebnis> = {}
  let postStatus = 204
  let gets = 0
  let idZaehler = 100

  const signiere = (text: string) => sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64')
  function auftrag(aktion: AuftragAktion, extra: Partial<PortalAuftrag> = {}): PortalAuftrag {
    return {
      schema: 1, id: GUID(++idZaehler), boxTokenHash: tokenHash(TOKEN), mandantId: mandant.A,
      erstelltAm: JETZT.toISOString(), gueltigBis: new Date(JETZT.getTime() + 3_600_000).toISOString(), aktion, ...extra,
    }
  }
  const liefere = (a: PortalAuftrag, signaturText?: string) => {
    const inhalt = JSON.stringify(a)
    ausstehend.push({ id: a.id, inhalt, signatur: signiere(signaturText ?? inhalt) })
    return a.id
  }

  const fakePortal: typeof fetch = async (url, init) => {
    const u = String(url)
    if (init?.method === 'GET' && u.endsWith('/api/box/auftraege')) {
      gets++
      return new Response(JSON.stringify({ auftraege: ausstehend }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const m = /\/api\/box\/auftraege\/([^/]+)\/ergebnis$/.exec(u)
    if (init?.method === 'POST' && m) {
      if (postStatus < 300) ergebnisse[m[1]!] = JSON.parse(String(init.body)) as AuftragErgebnis
      return new Response(null, { status: postStatus })
    }
    return new Response(null, { status: 404 })
  }
  const abruf = (cfg: AuftraegeConfig = config) => holeUndFuehreAus(idb.db, cfg, undefined, { fetchFn: fakePortal, jetzt: () => JETZT })
  const zaehle = async (tabelle: typeof artikel | typeof bonierdrucker | typeof kategorien, m: string) =>
    (await idb.db.select({ n: count() }).from(tabelle).where(eq(tabelle.mandantId, m)))[0]!.n

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: mockFoClient() })
    for (const [nr, m] of [[1, 'A'], [2, 'B']] as const) {
      const s = await srv.fastify.inject({ method: 'POST', url: '/api/setup', headers: { 'x-setup-token': TEST_SETUP_TOKEN }, payload: setupInput(nr) })
      if (s.statusCode !== 201) throw new Error(`Setup ${nr} (${s.statusCode}): ${s.body}`)
      const login = (await srv.fastify.inject({
        method: 'POST', url: '/api/auth/login',
        payload: { email: `admin${nr}@portal-auftraege.at`, passwort: 'portal-auftraege-passwort-123' },
      })).json()
      mandant[m] = srv.fastify.jwt.decode<{ mandantId: string }>(login.token)!.mandantId
    }
  }, 120_000)

  afterAll(async () => { await srv.fastify.close(); await idb.zerstoeren() })

  it('Layout: legt Gruppen und Artikel an, berührt den anderen Mandanten nicht, meldet nur Zahlen', async () => {
    const bVorher = { a: await zaehle(artikel, mandant.B), k: await zaehle(kategorien, mandant.B) }
    const id = liefere(auftrag({ art: 'layout-anwenden', layout }))
    const e = await abruf()
    expect(e).toEqual({ bearbeitet: 1, angewendet: 1, nachgemeldet: 0 })

    const namen = (await idb.db.select({ n: artikel.bezeichnung }).from(artikel).where(eq(artikel.mandantId, mandant.A))).map(a => a.n)
    expect(namen).toEqual(expect.arrayContaining(['Bier 0,5l', 'Cola 0,33l']))
    expect(await zaehle(artikel, mandant.B)).toBe(bVorher.a)
    expect(await zaehle(kategorien, mandant.B)).toBe(bVorher.k)

    const erg = ergebnisse[id]!
    expect(erg.status).toBe('angewendet')
    expect(erg.zusammenfassung).toContain('1 neue Gruppe')
    // Datenschutz: kein Artikelname im Ergebnis
    expect(JSON.stringify(erg)).not.toMatch(/Bier|Cola|Getränke/)

    const [zeile] = await idb.db.select().from(portalAuftraegeErledigt).where(eq(portalAuftraegeErledigt.auftragId, id))
    expect(zeile).toMatchObject({ status: 'angewendet', art: 'layout-anwenden', mandantId: mandant.A })
    expect(zeile!.gemeldetAm).not.toBeNull()
    const audit = await idb.db.select().from(auditLogs).where(and(eq(auditLogs.aktion, 'portal.auftrag_ausgefuehrt'), eq(auditLogs.mandantId, mandant.A)))
    expect(audit.length).toBeGreaterThanOrEqual(1)
  })

  it('derselbe Auftrag erneut ausgeliefert: wird NICHT noch einmal ausgeführt', async () => {
    const vorher = await zaehle(artikel, mandant.A)
    const e = await abruf()                       // `ausstehend` liefert den ersten Auftrag weiter aus
    expect(e).toEqual({ bearbeitet: 0, angewendet: 0, nachgemeldet: 0 })
    expect(await zaehle(artikel, mandant.A)).toBe(vorher)
  })

  it('ein zweites Layout mit denselben Namen legt nichts doppelt an (wiederholbar)', async () => {
    ausstehend = []
    const vorher = await zaehle(artikel, mandant.A)
    liefere(auftrag({ art: 'layout-anwenden', layout }))
    expect((await abruf()).angewendet).toBe(1)
    expect(await zaehle(artikel, mandant.A)).toBe(vorher)
  })

  it('Bonierdrucker: neue werden angelegt, gleichnamige bleiben unverändert', async () => {
    ausstehend = []
    const id1 = liefere(auftrag({ art: 'bonierdrucker-anlegen', drucker: [{ name: 'Küche', ip: '192.168.1.50', port: 9100 }, { name: 'Bar', ip: '192.168.1.51', port: 9100 }] }))
    await abruf()
    expect(ergebnisse[id1]!.zusammenfassung).toBe('Bonierdrucker: 2 angelegt, 0 gab es schon.')
    ausstehend = []
    const id2 = liefere(auftrag({ art: 'bonierdrucker-anlegen', drucker: [{ name: 'küche', ip: '10.0.0.9', port: 9100 }, { name: 'Terrasse', ip: '192.168.1.52', port: 9100 }] }))
    await abruf()
    expect(ergebnisse[id2]!.zusammenfassung).toBe('Bonierdrucker: 1 angelegt, 1 gab es schon.')
    const liste = await idb.db.select().from(bonierdrucker).where(eq(bonierdrucker.mandantId, mandant.A))
    expect(liste.map(d => d.name).sort()).toEqual(['Bar', 'Küche', 'Terrasse'])
    expect(liste.find(d => d.name === 'Küche')!.ip).toBe('192.168.1.50')   // nicht überschrieben
    expect(await zaehle(bonierdrucker, mandant.B)).toBe(0)
  })

  it('Kassen benennen: setzt die Bezeichnung, unbekannte Kassen werden gemeldet, nie angelegt', async () => {
    ausstehend = []
    const kassenVorher = (await idb.db.select().from(kassen)).length
    const id = liefere(auftrag({ art: 'kassen-benennen', kassen: [{ kassenId: 'PA-001', bezeichnung: 'Schank' }, { kassenId: 'PA-099', bezeichnung: 'Gibt es nicht' }] }))
    await abruf()
    expect(ergebnisse[id]).toMatchObject({ status: 'angewendet', zusammenfassung: 'Kassen benannt: 1 von 2.' })
    expect(ergebnisse[id]!.zeilen[0]).toContain('1 Kasse gibt es bei dem Betrieb nicht')
    const [k] = await idb.db.select().from(kassen).where(and(eq(kassen.mandantId, mandant.A), eq(kassen.kassenId, 'PA-001')))
    expect(k!.bezeichnung).toBe('Schank')
    expect((await idb.db.select().from(kassen)).length).toBe(kassenVorher)

    ausstehend = []
    const nur = liefere(auftrag({ art: 'kassen-benennen', kassen: [{ kassenId: 'PA-099', bezeichnung: 'x' }] }))
    await abruf()
    expect(ergebnisse[nur]!.status).toBe('fehlgeschlagen')
  })

  it('Abgelehnt: falsche Signatur, andere Box, abgelaufen, unbekannter Betrieb, unbekannte Art — und es ändert sich nichts', async () => {
    ausstehend = []
    const vorher = { a: await zaehle(artikel, mandant.A), d: await zaehle(bonierdrucker, mandant.A) }
    const drucker = { art: 'bonierdrucker-anlegen' as const, drucker: [{ name: 'Böse', ip: '6.6.6.6', port: 9100 }] }
    const falscheSignatur = liefere(auftrag(drucker), '{"anderer":"text"}')
    const andereBox = liefere(auftrag(drucker, { boxTokenHash: tokenHash(`kpt_${'z'.repeat(43)}`) }))
    const abgelaufen = liefere(auftrag(drucker, { gueltigBis: new Date(JETZT.getTime() - 1000).toISOString() }))
    const fremderBetrieb = liefere(auftrag(drucker, { mandantId: GUID(555) }))
    const unbekannteArt = (() => {
      const a = auftrag(drucker)
      const inhalt = JSON.stringify({ ...a, aktion: { art: 'kasse-anlegen', kassenId: 'X-1' } })
      ausstehend.push({ id: a.id, inhalt, signatur: signiere(inhalt) })
      return a.id
    })()
    const e = await abruf()
    expect(e).toEqual({ bearbeitet: 5, angewendet: 0, nachgemeldet: 0 })
    for (const id of [falscheSignatur, andereBox, abgelaufen, fremderBetrieb, unbekannteArt]) expect(ergebnisse[id]!.status).toBe('abgelehnt')
    expect(ergebnisse[falscheSignatur]!.zusammenfassung).toBe('Die Signatur stimmt nicht.')
    expect(ergebnisse[fremderBetrieb]!.zusammenfassung).toBe('Diesen Betrieb gibt es auf dieser Box nicht.')
    expect(await zaehle(artikel, mandant.A)).toBe(vorher.a)
    expect(await zaehle(bonierdrucker, mandant.A)).toBe(vorher.d)
    const abgelehntAudit = await idb.db.select().from(auditLogs).where(eq(auditLogs.aktion, 'portal.auftrag_abgelehnt'))
    expect(abgelehntAudit.length).toBeGreaterThanOrEqual(5)
  })

  it('Rückmeldung scheitert: der Auftrag läuft nicht doppelt, die Meldung wird beim nächsten Abruf nachgeholt', async () => {
    ausstehend = []; ergebnisse = {}
    postStatus = 503
    const id = liefere(auftrag({ art: 'bonierdrucker-anlegen', drucker: [{ name: 'Nachmelder', ip: '192.168.1.60', port: 9100 }] }))
    expect(await abruf()).toEqual({ bearbeitet: 1, angewendet: 1, nachgemeldet: 0 })
    expect(ergebnisse[id]).toBeUndefined()
    const [offen] = await idb.db.select().from(portalAuftraegeErledigt).where(eq(portalAuftraegeErledigt.auftragId, id))
    expect(offen!.gemeldetAm).toBeNull()

    postStatus = 204
    const druckerVorher = await zaehle(bonierdrucker, mandant.A)
    expect(await abruf()).toEqual({ bearbeitet: 0, angewendet: 0, nachgemeldet: 1 })
    expect(ergebnisse[id]!.status).toBe('angewendet')
    expect(await zaehle(bonierdrucker, mandant.A)).toBe(druckerVorher)
    expect(await abruf()).toEqual({ bearbeitet: 0, angewendet: 0, nachgemeldet: 0 })
  })

  // -------------------------------------------------------------------------
  // Netzscan: ein nachgebautes LAN — Bondrucker auf .50 (9100 + SNMP), Router auf .1 (nur Weboberfläche)
  // -------------------------------------------------------------------------
  let verbindungen = 0
  const lan: ScanWerkzeuge = {
    verbinde: async (ip, port) => { verbindungen++; return (ip === '192.168.1.50' && port === 9100) || (ip === '192.168.1.1' && port === 80) },
    snmp:     async ip => (ip === '192.168.1.50' ? { beschreibung: 'EPSON TM-T88VI', name: null } : null),
  }
  const scanAbruf = (aktiv: boolean) => holeUndFuehreAus(idb.db, { ...config, PORTAL_NETZSCAN_AKTIV: aktiv }, undefined, {
    fetchFn: fakePortal, jetzt: () => JETZT, scan: { werkzeuge: lan, eigeneAdressen: async () => [] },
  })
  const GEFUNDEN = [
    { ip: '192.168.1.50', ports: [9100], drucker: true,  modell: 'EPSON TM-T88VI', name: null },
    { ip: '192.168.1.1',  ports: [80],   drucker: false, modell: null, name: null },
  ]

  it('Netzscan ohne PORTAL_NETZSCAN_AKTIV: abgelehnt, keine einzige Verbindung ins LAN', async () => {
    ausstehend = []; ergebnisse = {}; verbindungen = 0
    const id = liefere(auftrag({ art: 'netz-scannen', bereiche: ['192.168.1.0/24'] }))
    expect(await scanAbruf(false)).toEqual({ bearbeitet: 1, angewendet: 0, nachgemeldet: 0 })
    expect(ergebnisse[id]).toMatchObject({ status: 'abgelehnt', zusammenfassung: expect.stringContaining('PORTAL_NETZSCAN_AKTIV') })
    expect(ergebnisse[id]!.geraete).toBeUndefined()
    expect(verbindungen).toBe(0)
  })

  it('Netzscan automatisch: Bereiche aus den bekannten Druckern, die Geräte gehen ans Portal — keine Namen aus der Kassa', async () => {
    ausstehend = []; ergebnisse = {}
    const id = liefere(auftrag({ art: 'netz-scannen', bereiche: [] }))
    expect(await scanAbruf(true)).toEqual({ bearbeitet: 1, angewendet: 1, nachgemeldet: 0 })
    const erg = ergebnisse[id]!
    expect(erg.status).toBe('angewendet')
    expect(erg.zusammenfassung).toMatch(/^Netzscan: 2 Geräte gefunden, davon 1 Drucker \(254 Adressen/)
    expect(erg.zeilen).toEqual(['Bereiche (automatisch aus den bekannten Druckern): 192.168.1.0/24'])
    expect(erg.geraete).toEqual(GEFUNDEN)
    // Datenschutz: die Namen der Bonierdrucker (Küche, Bar …) bleiben auf der Box
    expect(JSON.stringify(erg)).not.toMatch(/Küche|Bar|Terrasse|Nachmelder/)

    const [zeile] = await idb.db.select().from(portalAuftraegeErledigt).where(eq(portalAuftraegeErledigt.auftragId, id))
    expect(zeile).toMatchObject({ art: 'netz-scannen', status: 'angewendet', geraete: GEFUNDEN })
    const [audit] = await idb.db.select().from(auditLogs)
      .where(and(eq(auditLogs.aktion, 'portal.auftrag_ausgefuehrt'), eq(auditLogs.mandantId, mandant.A)))
      .orderBy(desc(auditLogs.createdAt)).limit(1)
    expect(audit!.details).toMatchObject({ art: 'netz-scannen' })
    expect(JSON.stringify(audit!.details)).not.toContain('192.168.1.50')
  })

  it('Netzscan für einen Betrieb ohne Drucker und ohne Bereich: fehlgeschlagen mit Hinweis, nichts gescannt', async () => {
    ausstehend = []; ergebnisse = {}; verbindungen = 0
    const id = liefere(auftrag({ art: 'netz-scannen', bereiche: [] }, { mandantId: mandant.B }))
    await scanAbruf(true)
    expect(ergebnisse[id]).toMatchObject({ status: 'fehlgeschlagen', zusammenfassung: expect.stringContaining('kein Netz') })
    expect(verbindungen).toBe(0)
  })

  it('Netzscan: ein signierter Auftrag mit öffentlichem Netz wird abgelehnt', async () => {
    ausstehend = []; ergebnisse = {}; verbindungen = 0
    const a = auftrag({ art: 'netz-scannen', bereiche: ['192.168.1.0/24'] })
    const inhalt = JSON.stringify({ ...a, aktion: { art: 'netz-scannen', bereiche: ['8.8.8.0/24'] } })
    ausstehend.push({ id: a.id, inhalt, signatur: signiere(inhalt) })
    await scanAbruf(true)
    expect(ergebnisse[a.id]).toMatchObject({ status: 'abgelehnt', zusammenfassung: 'Der Auftrag hat keine bekannte Form oder Art.' })
    expect(verbindungen).toBe(0)
  })

  it('Netzscan: scheitert die Rückmeldung, kommen die Geräte beim Nachmelden mit — gescannt wird nur einmal', async () => {
    ausstehend = []; ergebnisse = {}
    postStatus = 503
    const id = liefere(auftrag({ art: 'netz-scannen', bereiche: ['192.168.1.0/24'] }))
    await scanAbruf(true)
    expect(ergebnisse[id]).toBeUndefined()
    postStatus = 204
    verbindungen = 0
    expect(await scanAbruf(true)).toEqual({ bearbeitet: 0, angewendet: 0, nachgemeldet: 1 })
    expect(ergebnisse[id]!.geraete).toEqual(GEFUNDEN)
    expect(verbindungen).toBe(0)
  })

  it('ausgeschaltet oder ohne Schlüssel: kein einziger Abruf beim Portal', async () => {
    const vorher = gets
    expect(await abruf({ ...config, PORTAL_AUFTRAEGE_AKTIV: false })).toEqual({ bearbeitet: 0, angewendet: 0, nachgemeldet: 0 })
    expect(await abruf({ ...config, PORTAL_AUFTRAG_OEFFENTLICH: undefined })).toEqual({ bearbeitet: 0, angewendet: 0, nachgemeldet: 0 })
    expect(await abruf({ ...config, PORTAL_URL: undefined })).toEqual({ bearbeitet: 0, angewendet: 0, nachgemeldet: 0 })
    expect(gets).toBe(vorher)
  })

  it('das Portal antwortet mit Fehler oder Unsinn: Fehler wird geworfen, nichts ausgeführt', async () => {
    const kaputt = (body: BodyInit | null, status = 200): typeof fetch => async () => new Response(body, { status })
    await expect(holeUndFuehreAus(idb.db, config, undefined, { fetchFn: kaputt(null, 500) })).rejects.toThrow(/HTTP 500/)
    await expect(holeUndFuehreAus(idb.db, config, undefined, { fetchFn: kaputt('{"auftraege":"nein"}') })).rejects.toThrow(/keine bekannte Form/)
  })
})
