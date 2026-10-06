/**
 * Integrationstest: Leitstand-Heartbeat gegen echtes PostgreSQL.
 *
 * Zwei Mandanten (Gasthof Mayr, Pension Huber) auf einer Box, dazu eine Kasse ohne Beleg, eine
 * außer Betrieb genommene, Sicherungen, gescheiterte Bonierungen, Drucker (echter Keep-Alive gegen
 * einen Attrappen-Drucker), ein Kartenterminal und SEE-Zustände. Geprüft wird, dass die
 * Quellen (Sammler) und der Bauer zusammen die richtige Meldung ergeben — und, der Kern des
 * Datenschutz-Grundsatzes: in der Datenbank stehen überall „Kanarienvögel" (Namen von Personen,
 * Artikel, Beträge, E-Mail-Adressen, Geräte-IPs, Geheimnisse), und KEINER davon taucht in dem auf,
 * was die Box an den Leitstand schickt.
 */

import net, { type AddressInfo } from 'node:net'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { LeitstandPayloadSchema, type LeitstandPayload } from '@kassa/shared'
import {
  belege, bonierBestellungen, bonierdrucker, dbSicherungen, depSicherungen, drucker, kassen, kunden, mandanten,
} from '../../src/db/schema.js'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'
import { baueHeartbeat, leererVerlauf, type Verlauf } from '../../src/services/leitstand-heartbeat.payload.js'
import { sammleRohdaten } from '../../src/services/leitstand-heartbeat.quellen.js'
import { _resetKeepAliveState, fuehreKeepAliveDurch } from '../../src/services/drucker-keepalive.service.js'
import { _resetZvtVerbindungen, getJob, starteZahlung } from '../../src/services/zvt/zvt.service.js'

const TOKEN = 'tok_Integration-0123456789abcdefXYZ'

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'ITEST-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}

/** Kanarienvögel: alles, was NICHT in die Meldung darf */
const KANARIEN = {
  adminName:     'Hans Geheimname',
  adminMail:     'hans.geheim@kanarie-mail.at',
  kellner:       'Kellnerin Vertraulich',
  artikel:       'Streng Vertrauliches Schnitzel',
  kundeName:     'Kundin Diskret',
  kundeMail:     'kundin@diskret-kunde.at',
  betragCent:    735142,                       // 7.351,42 €
  betragText:    '7351',
  druckerIp1:    '192.168.77.5',
  druckerIp2:    '10.99.88.7',
  zvtIp:         '172.31.45.6',
  passwort:      'kanarie-passwort-4711',
  firmaUid1:     'ATU99999911',
}

const stundenHer = (h: number) => new Date(Date.now() - h * 3_600_000)
const minutenHer = (m: number) => new Date(Date.now() - m * 60_000)

describe('Leitstand-Heartbeat (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let tokenA: string
  let kasseA: string, kasseB: string, kasseLeer: string, kasseStill: string
  let mandantA: string, mandantB: string
  let ctrlDir: string
  let attrappe: Server
  let empfangen: Array<{ authorization: string | undefined; body: string }> = []
  let attrappeUrl: string
  const fakeDrucker: net.Server[] = []

  const optionen = (jetzt?: Date) => ({
    db: idb.db, version: '0.8.54', dbBackupDir: process.cwd(), dbBackupMaxStunden: 26, depBackupMaxStunden: 26,
    statfsFn: async () => ({ bsize: 1, blocks: 500 * 1024 ** 3, bavail: 300 * 1024 ** 3 }),
    updateControlDir: ctrlDir, fernwartungStatusDir: ctrlDir, backupStatusDir: join(ctrlDir, 'gibt-es-nicht'),
    imContainer: false, kernelRelease: '6.1.0-generic',
    ...(jetzt && { jetzt: () => jetzt }),
  })

  /** Sammler + Bauer, genau wie der Dienst sie nacheinander aufruft */
  async function meldung(opts: { jetzt?: Date; verlauf?: Verlauf } = {}) {
    const roh = await sammleRohdaten(optionen(opts.jetzt))
    return baueHeartbeat(roh, opts.verlauf ?? leererVerlauf())
  }
  const kasseVon = (p: LeitstandPayload, kassenId: string) => p.kassen!.find((k) => k.kassenId === kassenId)!
  const codes = (p: LeitstandPayload) => (p.fehler ?? []).map((f) => f.code)

  async function einrichten(nr: number, firmenname: string, kassenId: string) {
    const input = {
      firmenname, uid: nr === 1 ? KANARIEN.firmaUid1 : 'ATU99999922', kassenId,
      finanzOnline: { teilnehmerId: `TID-LS-${nr}`, benutzerkennung: `BID-LS-${nr}`, pin: `PIN-LS-${nr}` },
      umgebung: 'test',
      admin: { name: nr === 1 ? KANARIEN.adminName : 'Admin Zwei', email: nr === 1 ? KANARIEN.adminMail : 'admin2@leitstand.at', passwort: KANARIEN.passwort },
    }
    const res = await srv.fastify.inject({ method: 'POST', url: '/api/setup', payload: input })
    if (res.statusCode !== 201) throw new Error(`Setup ${nr} (${res.statusCode}): ${res.body}`)
    const login = (await srv.fastify.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: input.admin.email, passwort: KANARIEN.passwort },
    })).json()
    return { token: login.token as string, kasseId: login.kassen[0].id as string, mandantId: login.mandant.id as string }
  }

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    ctrlDir = mkdtempSync(join(tmpdir(), 'kassa-leitstand-int-'))

    // Attrappe des Leitstands
    attrappe = createServer((req, res) => {
      const teile: Buffer[] = []
      req.on('data', (c: Buffer) => teile.push(c))
      req.on('end', () => {
        empfangen.push({ authorization: req.headers.authorization, body: Buffer.concat(teile).toString('utf8') })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, intervallSekunden: 60, hinweise: [] }))
      })
    })
    await new Promise<void>((r) => attrappe.listen(0, '127.0.0.1', r))
    attrappeUrl = `http://127.0.0.1:${(attrappe.address() as AddressInfo).port}/api/v1/heartbeat`

    srv = await buildTestServer(idb.db, {
      finanzOnlineClient: mockFoClient(),
      config: { LEITSTAND_URL: attrappeUrl, LEITSTAND_TOKEN: TOKEN, LEITSTAND_INSECURE_HTTP: 'true' },
      leitstandTest: { quellen: { updateControlDir: ctrlDir, fernwartungStatusDir: ctrlDir, backupStatusDir: join(ctrlDir, 'gibt-es-nicht'), imContainer: false } },
    })

    const a = await einrichten(1, 'Gasthof Mayr', 'KASSE-01')
    const b = await einrichten(2, 'Pension Huber', 'HUB-01')
    tokenA = a.token; kasseA = a.kasseId; mandantA = a.mandantId; kasseB = b.kasseId; mandantB = b.mandantId

    // Eine dritte Kasse OHNE Beleg und eine außer Betrieb genommene (Kopien einer vorhandenen Kasse)
    const [vorlage] = await idb.db.select().from(kassen).where(eq(kassen.id, kasseA))
    const { id: _id, ...ohneId } = vorlage!
    const kopie = async (kassenId: string, status: string) => {
      const [neu] = await idb.db.insert(kassen).values({ ...ohneId, kassenId, status, letzteBelegNummer: 0, letzterBelegCode: null }).returning({ id: kassen.id })
      return neu!.id
    }
    kasseLeer  = await kopie('KASSE-LEER', 'aktiv')
    kasseStill = await kopie('KASSE-STILL', 'ausser_betrieb')

    // Kanarienvögel in die Datenbank: Kunde, Artikel (über die API), Beleg mit hohem Betrag
    await idb.db.insert(kunden).values({
      mandantId: mandantA, nummer: 1, vorname: 'Kundin', nachname: 'Diskret', email: KANARIEN.kundeMail, telefon: '+43 664 0000000', strasse: 'Geheimgasse 1',
    })
    const kellner = await srv.fastify.inject({
      method: 'POST', url: '/api/users', headers: { authorization: `Bearer ${tokenA}` },
      payload: { name: KANARIEN.kellner, rolle: 'kellner', berechtigungen: [], kassenIds: [kasseA], pin: '4711' },
    })
    expect([200, 201]).toContain(kellner.statusCode)
    const artikel = await srv.fastify.inject({
      method: 'POST', url: '/api/artikel', headers: { authorization: `Bearer ${tokenA}` },
      payload: { bezeichnung: KANARIEN.artikel, preisBruttoCent: KANARIEN.betragCent, mwstSatz: 'normal' },
    })
    expect([200, 201]).toContain(artikel.statusCode)
    const beleg = await srv.fastify.inject({
      method: 'POST', url: '/api/belege/barzahlung', headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        kasseId: kasseA,
        positionen: [{ bezeichnung: KANARIEN.artikel, preisBruttoCent: KANARIEN.betragCent, mwstSatz: 'normal', menge: 1 }],
        zahlung: { barCent: KANARIEN.betragCent, karteCent: 0, sonstigeCent: 0 },
      },
    })
    expect(beleg.statusCode).toBe(201)
  })

  afterAll(async () => {
    _resetKeepAliveState()
    _resetZvtVerbindungen()
    for (const d of fakeDrucker) await new Promise<void>((r) => d.close(() => r()))
    await new Promise<void>((r) => { attrappe?.closeAllConnections(); attrappe?.close(() => r()) })
    await srv?.close()
    await idb?.zerstoeren()
    if (ctrlDir) rmSync(ctrlDir, { recursive: true, force: true })
  })

  // ── Kassen ─────────────────────────────────────────────────────────────────

  it('zwei Mandanten auf einer Box: kassen[] mit Firma, Kassen-ID und Signatur — nur aktive Kassen', async () => {
    const { payload: p } = await meldung()
    expect(LeitstandPayloadSchema.safeParse(p).success).toBe(true)
    expect(p.kassen!.map((k) => `${k.firmenname}/${k.kassenId}`)).toEqual([
      'Gasthof Mayr/KASSE-01', 'Gasthof Mayr/KASSE-LEER', 'Pension Huber/HUB-01',
    ])
    // die außer Betrieb genommene Kasse fehlt
    expect(p.kassen!.some((k) => k.kassenId === 'KASSE-STILL')).toBe(false)
    // Signatur wie in der Datenbank
    const [dbA] = await idb.db.select({ fo: kassen.bei_fo_registriert }).from(kassen).where(eq(kassen.id, kasseA))
    expect(kasseVon(p, 'KASSE-01').signatur).toEqual({ seeOk: true, finanzOnlineRegistriert: dbA!.fo })
    expect(p.box.version).toBe('0.8.54')
    expect(p.db).toMatchObject({ ok: true })
    expect(p.db!.latenzMs).toBeGreaterThanOrEqual(0)
    expect(p.fehler).toBeUndefined()                      // gesunde Box ohne Störungen
  })

  it('letzterBelegAm: der Zeitstempel des letzten Belegs; eine Kasse ohne Beleg meldet null', async () => {
    const { payload: p } = await meldung()
    const [letzter] = await idb.db.select({ am: belege.belegDatum }).from(belege)
      .where(eq(belege.kasseId, kasseA)).orderBy(belege.belegNummer)
    const alle = await idb.db.select({ am: belege.belegDatum, nr: belege.belegNummer }).from(belege).where(eq(belege.kasseId, kasseA))
    const neuester = alle.sort((x, y) => y.nr - x.nr)[0]!
    expect(alle.length).toBeGreaterThanOrEqual(2)           // Startbeleg + Barzahlung
    expect(letzter).toBeDefined()
    expect(kasseVon(p, 'KASSE-01').letzterBelegAm).toBe(neuester.am.toISOString())
    expect(kasseVon(p, 'KASSE-LEER').letzterBelegAm).toBeNull()
    expect(kasseVon(p, 'HUB-01').letzterBelegAm).toMatch(/^\d{4}-\d{2}-\d{2}T/)   // Startbeleg der Einrichtung
  })

  it('ein neuer Beleg verschiebt letzterBelegAm', async () => {
    const vorher = kasseVon((await meldung()).payload, 'KASSE-01').letzterBelegAm!
    await new Promise((r) => setTimeout(r, 15))
    const res = await srv.fastify.inject({
      method: 'POST', url: '/api/belege/barzahlung', headers: { authorization: `Bearer ${tokenA}` },
      payload: { kasseId: kasseA, positionen: [{ bezeichnung: 'Kaffee', preisBruttoCent: 300, mwstSatz: 'normal', menge: 1 }], zahlung: { barCent: 300, karteCent: 0, sonstigeCent: 0 } },
    })
    expect(res.statusCode).toBe(201)
    const nachher = kasseVon((await meldung()).payload, 'KASSE-01').letzterBelegAm!
    expect(new Date(nachher).getTime()).toBeGreaterThan(new Date(vorher).getTime())
  })

  it('stillgelegte Mandanten (status ≠ aktiv) und ihre Kassen fehlen', async () => {
    await idb.db.update(mandanten).set({ status: 'inaktiv' }).where(eq(mandanten.id, mandantB))
    try {
      const { payload: p } = await meldung()
      expect(p.kassen!.map((k) => k.kassenId)).toEqual(['KASSE-01', 'KASSE-LEER'])
    } finally {
      await idb.db.update(mandanten).set({ status: 'aktiv' }).where(eq(mandanten.id, mandantB))
    }
  })

  // ── Signatur (SEE) ─────────────────────────────────────────────────────────

  it('SEE ausgefallen und Zertifikat abgelaufen: seeOk false, Störungen mit Kasse und Beginn', async () => {
    const seit = stundenHer(2)
    const abgelaufen = new Date(Date.now() - 3 * 86_400_000)
    await idb.db.update(kassen).set({ seeAusgefallenSeit: seit }).where(eq(kassen.id, kasseB))
    await idb.db.update(kassen).set({ seeGueltigBis: abgelaufen }).where(eq(kassen.id, kasseLeer))
    try {
      const { payload: p } = await meldung()
      expect(kasseVon(p, 'HUB-01').signatur?.seeOk).toBe(false)
      expect(kasseVon(p, 'KASSE-LEER').signatur?.seeOk).toBe(false)
      expect(kasseVon(p, 'KASSE-01').signatur?.seeOk).toBe(true)
      expect(p.fehler).toEqual(expect.arrayContaining([
        { code: 'signatur.ausgefallen', schwere: 'fehler', text: 'Signatureinheit ausgefallen (Kasse HUB-01)', seit: seit.toISOString() },
        { code: 'signatur.zertifikat-abgelaufen', schwere: 'fehler', text: 'SEE-Zertifikat abgelaufen (Kasse KASSE-LEER)', seit: abgelaufen.toISOString() },
      ]))
    } finally {
      await idb.db.update(kassen).set({ seeAusgefallenSeit: null }).where(eq(kassen.id, kasseB))
      const [vorlage] = await idb.db.select({ bis: kassen.seeGueltigBis }).from(kassen).where(eq(kassen.id, kasseA))
      await idb.db.update(kassen).set({ seeGueltigBis: vorlage!.bis }).where(eq(kassen.id, kasseLeer))
    }
  })

  // ── Sicherungen ────────────────────────────────────────────────────────────

  it('Sicherungen: Alter der letzten ERFOLGREICHEN DB-Sicherung und des DEP-Archivs; veraltet → Störung', async () => {
    await idb.db.delete(dbSicherungen)
    await idb.db.delete(depSicherungen)
    await idb.db.insert(dbSicherungen).values([
      { erstelltAm: stundenHer(3), dateiname: 'a.sql', dateipfad: '/x/a.sql', erfolgreich: true },
      { erstelltAm: stundenHer(1), dateiname: 'b.sql', dateipfad: '/x/b.sql', erfolgreich: false, fehler: 'pg_dump: Platte voll' },   // zählt nicht
    ])
    await idb.db.insert(depSicherungen).values({
      mandantId: mandantA, kasseId: kasseA, erstelltAm: stundenHer(40), format: 'dep7', anzahlBelege: 5, dateipfad: '/x/dep.json', dateiname: 'dep.json',
    })
    const { payload: p } = await meldung()
    expect(p.sicherungen!.dbAlterStunden).toBeCloseTo(3, 0)
    expect(p.sicherungen!.depAlterStunden).toBeCloseTo(40, 0)
    expect(p.fehler).toHaveLength(1)
    expect(p.fehler![0]).toMatchObject({ code: 'sicherung.veraltet', schwere: 'fehler', text: 'DEP-Archiv ist veraltet' })
    // „seit" = letzte Sicherung + 26 h (stabil, ändert sich nicht von Meldung zu Meldung)
    expect(new Date(p.fehler![0]!.seit!).getTime()).toBeCloseTo(stundenHer(40).getTime() + 26 * 3_600_000, -4)
    await idb.db.delete(dbSicherungen)
    await idb.db.delete(depSicherungen)
  })

  it('noch keine Sicherung (frische Installation): weder Alter noch Störung', async () => {
    await idb.db.delete(dbSicherungen)
    await idb.db.delete(depSicherungen)
    const { payload: p } = await meldung()
    expect(p.sicherungen).toBeUndefined()
    expect(p.fehler).toBeUndefined()
  })

  // ── Bonierung ──────────────────────────────────────────────────────────────

  it('Bonierungen der letzten 15 Minuten: gezählt wird, was bei mindestens einem Ziel scheiterte', async () => {
    await idb.db.delete(bonierBestellungen)
    const ziel = (erfolgreich: boolean, istBackup = false) => ({
      bonNummer: 'B-1', stationen: [{ station: 'kueche', ip: KANARIEN.druckerIp1, positionen: 1, erfolgreich, ...(erfolgreich ? {} : { fehler: 'ECONNREFUSED' }) }],
      drucker: istBackup ? [{ druckerId: randomUUID(), name: 'Zweitdrucker', ip: KANARIEN.druckerIp2, positionen: 1, erfolgreich, istBackup: true }] : [],
    })
    const zeile = (ergebnis: unknown, am: Date) => ({
      bestellId: randomUUID(), mandantId: mandantA, kasseId: kasseA, bonNummer: 'B-1', ergebnis, createdAt: am, updatedAt: am,
    })
    await idb.db.insert(bonierBestellungen).values([
      zeile(ziel(false), minutenHer(4)),                    // zählt (Küche scheiterte)
      zeile(ziel(true), minutenHer(3)),                     // alles zugestellt
      zeile(ziel(false), minutenHer(40)),                   // zu alt
      zeile(null, minutenHer(2)),                           // läuft noch (kein Ergebnis)
      zeile({ kaputt: true }, minutenHer(2)),               // unlesbarer Stand
    ])
    const { payload: p } = await meldung()
    expect(p.fehler).toEqual([{
      code: 'bonierung.fehlgeschlagen', schwere: 'fehler',
      text: '1 Bonierung in den letzten 15 Minuten fehlgeschlagen', seit: expect.any(String),
    }])
    expect(Math.abs(new Date(p.fehler![0]!.seit!).getTime() - minutenHer(4).getTime())).toBeLessThan(2000)

    // nur ein Zweitdrucker betroffen → Warnung
    await idb.db.delete(bonierBestellungen)
    const nurBackup = { bonNummer: 'B-2', stationen: [], drucker: [{ druckerId: randomUUID(), name: 'Zweitdrucker', ip: KANARIEN.druckerIp2, positionen: 1, erfolgreich: false, istBackup: true, fehler: 'x' }] }
    await idb.db.insert(bonierBestellungen).values([zeile(nurBackup, minutenHer(1)), zeile(nurBackup, minutenHer(2))])
    const zwei = (await meldung()).payload
    expect(zwei.fehler).toEqual([expect.objectContaining({ schwere: 'warnung', text: '2 Bonierungen in den letzten 15 Minuten fehlgeschlagen' })])
    await idb.db.delete(bonierBestellungen)
  })

  // ── Drucker (echter Keep-Alive gegen Attrappen-Drucker) ────────────────────

  it('Drucker: Zustand aus dem Keep-Alive; erst ab 5 Minuten Ausfall eine Störung — mit gleichbleibendem Beginn', async () => {
    _resetKeepAliveState()
    const fake = net.createServer((sock) => {
      sock.on('data', (c) => { if (c[0] === 0x10 && c[1] === 0x04) sock.write(Buffer.from([0x16])) })
      sock.on('error', () => undefined)
    })
    fakeDrucker.push(fake)
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r))
    const port = (fake.address() as AddressInfo).port
    await idb.db.insert(drucker).values({ mandantId: mandantA, name: 'Theken-Bondrucker', ip: '127.0.0.1', port })
    await idb.db.insert(bonierdrucker).values({ mandantId: mandantA, name: `Küche ${KANARIEN.druckerIp1}`, ip: '127.0.0.1', port: 1 })
    await fuehreKeepAliveDurch(idb.db, Date.now(), { force: true })

    const erste = await meldung()
    // zwei Mandanten auf der Box → die Namen tragen die Firma
    expect(erste.payload.drucker).toEqual([
      { name: 'Küche … (Gasthof Mayr)', ok: false, zuletztOkAm: null },
      { name: 'Theken-Bondrucker (Gasthof Mayr)', ok: true, zuletztOkAm: expect.any(String) },
    ])
    expect(erste.payload.fehler).toBeUndefined()                       // noch keine 5 Minuten

    // 6 Minuten später (der Keep-Alive-Cache ist noch „frisch" genug): Störung seit der ersten Beobachtung
    const spaeter = new Date(Date.now() + 6 * 60_000)
    const zweite = await meldung({ jetzt: spaeter, verlauf: erste.verlauf })
    expect(zweite.payload.fehler).toEqual([expect.objectContaining({ code: 'drucker.offline', schwere: 'warnung', text: 'Küche … (Gasthof Mayr) nicht erreichbar' })])
    const seit1 = zweite.payload.fehler![0]!.seit
    const dritte = await meldung({ jetzt: new Date(spaeter.getTime() + 60_000), verlauf: zweite.verlauf })
    expect(dritte.payload.fehler![0]!.seit).toBe(seit1)

    await idb.db.delete(drucker)
    await idb.db.delete(bonierdrucker)
    _resetKeepAliveState()
  })

  // ── Kartenterminal ─────────────────────────────────────────────────────────

  it('Kartenterminal: eingerichtet, aber nie benutzt → „erreichbar" unbekannt; nach einer gescheiterten Zahlung → false + Störung', async () => {
    _resetZvtVerbindungen()
    // freier Port, auf dem niemand lauscht
    const probe = net.createServer()
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
    const zuPort = (probe.address() as AddressInfo).port
    await new Promise<void>((r) => probe.close(() => r()))
    await idb.db.update(kassen).set({ zvtAktiv: true, zvtIp: '127.0.0.1', zvtPort: zuPort }).where(eq(kassen.id, kasseA))
    try {
      const vorher = (await meldung()).payload
      expect(vorher.zahlterminal).toEqual({ konfiguriert: true })
      expect(vorher.fehler).toBeUndefined()

      const { jobId } = await starteZahlung({ kasseId: kasseA, betragCent: 1000 }, mandantA, { db: idb.db })
      for (let i = 0; i < 100 && getJob(jobId)?.status !== 'fehler'; i++) await new Promise((r) => setTimeout(r, 30))
      expect(getJob(jobId)?.status).toBe('fehler')

      const nachher = (await meldung()).payload
      expect(nachher.zahlterminal).toEqual({ konfiguriert: true, erreichbar: false })
      expect(nachher.fehler).toEqual([expect.objectContaining({ code: 'zahlterminal.nicht-erreichbar', schwere: 'warnung', text: 'Zahlterminal nicht erreichbar' })])
      expect(JSON.stringify(nachher)).not.toContain('127.0.0.1')
    } finally {
      await idb.db.update(kassen).set({ zvtAktiv: false, zvtIp: null, zvtPort: 20007 }).where(eq(kassen.id, kasseA))
      _resetZvtVerbindungen()
    }
  })

  it('Kartenterminal im Stub-Modus oder deaktiviert gilt als nicht eingerichtet', async () => {
    await idb.db.update(kassen).set({ zvtAktiv: true, zvtIp: 'stub' }).where(eq(kassen.id, kasseA))
    try {
      expect((await meldung()).payload.zahlterminal).toEqual({ konfiguriert: false })
    } finally {
      await idb.db.update(kassen).set({ zvtAktiv: false, zvtIp: null }).where(eq(kassen.id, kasseA))
    }
  })

  // ── Datenschutz: Kanarienvögel ─────────────────────────────────────────────

  it('Datenschutz: kein Name, Artikel, Betrag, keine E-Mail, IP oder Geheimnis aus der Datenbank gelangt in die gesendete Meldung', async () => {
    // alles Heikle zusätzlich in Bezeichnungen legen, die in die Meldung dürfen (Kasse, Drucker, Firma)
    await idb.db.update(kassen).set({ bezeichnung: `Bar ${KANARIEN.druckerIp2}`, zvtAktiv: true, zvtIp: KANARIEN.zvtIp, zvtPasswort: '123456', druckerIp: KANARIEN.druckerIp1 }).where(eq(kassen.id, kasseA))
    await idb.db.insert(drucker).values({ mandantId: mandantA, name: `Bon ${KANARIEN.druckerIp1}`, ip: KANARIEN.druckerIp1, port: 9100 })
    _resetKeepAliveState()

    empfangen = []
    const res = await srv.fastify.inject({ method: 'POST', url: '/api/system/leitstand/test', headers: { authorization: `Bearer ${tokenA}` } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ ok: true, status: 200 })
    expect(empfangen).toHaveLength(1)
    expect(empfangen[0]!.authorization).toBe(`Bearer ${TOKEN}`)

    const text = empfangen[0]!.body
    const gesendet = JSON.parse(text) as LeitstandPayload
    expect(LeitstandPayloadSchema.safeParse(gesendet).success).toBe(true)
    expect(gesendet.kassen!.length).toBeGreaterThanOrEqual(3)           // die Meldung ist nicht leer — der Test prüft etwas

    // 1. nichts von dem, was Menschen/Gäste/Kunden eingegeben haben
    for (const verboten of [
      KANARIEN.adminName, 'Geheimname', KANARIEN.adminMail, 'kanarie-mail', KANARIEN.kellner, KANARIEN.artikel, 'Schnitzel',
      KANARIEN.kundeName, 'Diskret', KANARIEN.kundeMail, 'Geheimgasse', '0000000',
      String(KANARIEN.betragCent), KANARIEN.betragText, '7.351', '7351,42',
      KANARIEN.druckerIp1, KANARIEN.druckerIp2, KANARIEN.zvtIp, '192.168', '10.99', '172.31',
      KANARIEN.passwort, TOKEN, KANARIEN.firmaUid1, 'ATU9999',
    ]) {
      expect(text, `„${verboten}" darf nicht in der Meldung stehen`).not.toContain(verboten)
    }
    // 2. Geheimnisse der Kasse (Webhook-Secret, Zertifikat, Schlüssel) — gelesen werden nur ausgewählte Spalten
    const [k] = await idb.db.select().from(kassen).where(eq(kassen.id, kasseA))
    for (const geheim of [k!.webhookSecret, k!.seePrivateKeyEnc.slice(0, 40), k!.seeZertifikatDer.slice(0, 40), k!.aesSchluesselEnc?.slice(0, 40) ?? 'x-kein-aes']) {
      expect(text).not.toContain(geheim)
    }
    // 3. strukturell: nur Felder der Allowlist (jedes Objekt strict) und nirgends eine IPv4-Adresse
    expect(text).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)
    // 4. Kasse, Firma und Drucker dürfen vorkommen — aber ohne die Adresse
    expect(kasseVon(gesendet, 'KASSE-01').bezeichnung).toBe('Bar …')

    await idb.db.delete(drucker)
    await idb.db.update(kassen).set({ bezeichnung: null, zvtAktiv: false, zvtIp: null, zvtPasswort: null, druckerIp: null }).where(eq(kassen.id, kasseA))
    _resetKeepAliveState()
  })

  it('die Abfragen der Quellen lesen keine Inhalte: nur aus den benötigten Spalten wird gelesen', async () => {
    // Der Sammler liefert Rohdaten ohne Betrags-, Positions- oder Personenfelder (typisiert und zur Laufzeit)
    const roh = await sammleRohdaten(optionen())
    const alleSchluessel = new Set<string>()
    const sammle = (x: unknown): void => {
      if (x instanceof Date || x === null || typeof x !== 'object') return
      if (Array.isArray(x)) { x.forEach(sammle); return }
      for (const [k, v] of Object.entries(x as Record<string, unknown>)) { alleSchluessel.add(k); sammle(v) }
    }
    sammle(roh)
    for (const verboten of ['positionen', 'betragNormalCent', 'summeBarCent', 'umsatzzaehlerCent', 'email', 'nachname', 'passwordHash', 'seePrivateKeyEnc', 'webhookSecret', 'zvtIp', 'zvtPasswort', 'druckerIp', 'maschinenlesbareCode']) {
      expect(alleSchluessel.has(verboten), verboten).toBe(false)
    }
  })
})
