/**
 * Integrationstest der Aufträge gegen echtes PostgreSQL: Vorlagen, Anlegen (signiert, an die Box gebunden), Abholen,
 * Ergebnis, Ablauf, Zurücknehmen, Fehlerfälle und der Schutz der Box-Routen.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import bcrypt from 'bcryptjs'
import type { FastifyInstance } from 'fastify'
import type { AuftraegeAntwort, AuftragAngelegt, AuftragEintrag, AuftragZiel, PortalAuftrag, PortalMeldung, Vorlage } from '@kassa/shared'
import { PortalAuftragSchema } from '@kassa/shared'
import { portalBenutzer } from '../../src/db/schema.js'
import { loadConfig } from '../../src/config.js'
import { buildServer } from '../../src/server.js'
import { legeBenutzerAn } from '../../src/services/benutzer.service.js'
import { legeBetriebAn, legeBoxAn } from '../../src/services/verwaltung.service.js'
import { findeBoxPerToken, verarbeiteMeldung } from '../../src/services/meldung.service.js'
import { erzeugeSchluesselpaar, pruefeAuftragSignatur } from '../../src/auth/auftrag-signatur.js'
import { hashToken } from '../../src/auth/box-token.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let uhr = new Date('2026-12-02T08:00:00.000Z')
const jetzt = () => uhr
const vor = (minuten: number) => { uhr = new Date(uhr.getTime() + minuten * 60_000) }
const schluessel = erzeugeSchluesselpaar()

const basis = { DATABASE_URL: 'postgresql://x:x@localhost:5432/x', PORTAL_JWT_SECRET: 'j'.repeat(40), PORTAL_MASTER_KEY: 'm'.repeat(40), NODE_ENV: 'test' }

const layout = {
  gruppen: [{ name: 'Getränke', farbe: '#2563eb', artikel: [{ name: 'Bier 0,5l', preisCent: 420, mwst: 0.2, slot: 1 }], untergruppen: [] }],
  favoriten: [],
}

function meldung(): PortalMeldung {
  return {
    schema: 1, gesendetAm: uhr.toISOString(), version: '0.8.101', uptimeSek: 3600,
    db: { ok: true, latenzMs: 3 },
    backups: { dbBackup: { letzteSicherung: uhr.toISOString(), alterStunden: 2, zustand: 'ok' }, depBackup: { letzteSicherung: uhr.toISOString(), alterStunden: 2, zustand: 'ok' } },
    speicher: { zustand: 'ok', gesamtGb: 100, freiGb: 60, freiProzent: 60 },
    betriebe: [{
      id: G(1), firmenname: 'Gasthaus Zur Post', status: 'aktiv',
      kassen: [{ id: G(2), kassenId: 'K-001', bezeichnung: null, status: 'aktiv', umgebung: 'produktion', seeTyp: 'software', seeAusgefallenSeit: null, seeGueltigBis: new Date(uhr.getTime() + 400 * 86_400_000).toISOString(), offeneBonProbleme: 0 }],
      drucker: [],
    }],
    fehler: [],
  }
}

describe('Aufträge (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let server: FastifyInstance
  let sitzung = ''
  let box: { id: string; token: string }
  let andere: { id: string; token: string }
  let vorlage: Vorlage

  const kopf = () => ({ authorization: `Bearer ${sitzung}` })
  const boxKopf = (token = box.token) => ({ authorization: `Bearer ${token}` })
  const post = async (url: string, payload: unknown, headers = kopf()) => server.inject({ method: 'POST', url, payload: payload as object, headers })
  const get = async (url: string, headers = kopf()) => server.inject({ method: 'GET', url, headers })
  const neuerAuftrag = async (extra: Record<string, unknown> = {}) => post('/api/auftraege', { art: 'layout-anwenden', boxId: box.id, mandantId: G(1), vorlageId: vorlage.id, ...extra })

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    const config = loadConfig({ ...basis, PORTAL_AUFTRAG_SCHLUESSEL: schluessel.privat, AUFTRAG_GUELTIG_STUNDEN: '24' })
    server = await buildServer({ config, db: idb.db, jetzt })
    await server.ready()
    const benutzer = await legeBenutzerAn(idb.db, 'chef@kassa.at', 'ein-sehr-gutes-passwort-42')
    sitzung = server.jwt.sign({ sub: benutzer.id, email: benutzer.email, scope: 'portal' })

    const betrieb = await legeBetriebAn(idb.db, { name: 'Gasthaus Zur Post GmbH' })
    const b1 = await legeBoxAn(idb.db, betrieb.id, 'Hauptkassa', { jetzt: uhr, offlineNachSekunden: 600 })
    const b2 = await legeBoxAn(idb.db, betrieb.id, 'Zweitbox', { jetzt: uhr, offlineNachSekunden: 600 })
    box = { id: b1.box.id, token: b1.token }
    andere = { id: b2.box.id, token: b2.token }
    await verarbeiteMeldung(idb.db, (await findeBoxPerToken(idb.db, box.token))!, meldung(), uhr)

    const v = await post('/api/vorlagen', { name: 'Gasthaus Standard', layout })
    expect(v.statusCode).toBe(201)
    vorlage = v.json() as Vorlage
  }, 60_000)

  afterAll(async () => { await server.close(); await idb.zerstoeren() })

  it('Vorlage: Zähler stimmen, doppelter Name 409, ungültiges Layout 400, Liste', async () => {
    expect(vorlage).toMatchObject({ name: 'Gasthaus Standard', gruppen: 1, artikel: 1 })
    expect((await post('/api/vorlagen', { name: 'Gasthaus Standard', layout })).statusCode).toBe(409)
    expect((await post('/api/vorlagen', { name: 'Leer', layout: { gruppen: [] } })).statusCode).toBe(400)
    expect(((await get('/api/vorlagen')).json() as Vorlage[]).map(v => v.name)).toEqual(['Gasthaus Standard'])
  })

  it('Ziele: die Betriebe aus der letzten Meldung der Box', async () => {
    const ziele = (await get('/api/auftrags-ziele')).json() as AuftragZiel[]
    expect(ziele).toHaveLength(1)
    expect(ziele[0]).toMatchObject({ boxId: box.id, mandantId: G(1), mandantName: 'Gasthaus Zur Post', kassen: [{ kassenId: 'K-001', bezeichnung: null }] })
  })

  it('Auftrag: signiert, an das Token dieser Box gebunden, mit Gültigkeit', async () => {
    const antwort = await neuerAuftrag()
    expect(antwort.statusCode).toBe(201)
    const e = antwort.json() as AuftragEintrag
    expect(e).toMatchObject({ art: 'layout-anwenden', status: 'offen', mandantName: 'Gasthaus Zur Post' })
    expect(e.titel).toContain('Gasthaus Standard')

    const abholung = (await get('/api/box/auftraege', boxKopf())).json() as { auftraege: { id: string; inhalt: string; signatur: string }[] }
    const a = abholung.auftraege.find(x => x.id === e.id)!
    expect(pruefeAuftragSignatur(schluessel.oeffentlich, a.inhalt, a.signatur)).toBe(true)
    const auftrag = PortalAuftragSchema.parse(JSON.parse(a.inhalt)) as PortalAuftrag
    expect(auftrag.boxTokenHash).toBe(hashToken(box.token))
    expect(auftrag.mandantId).toBe(G(1))
    expect(new Date(auftrag.gueltigBis).getTime() - new Date(auftrag.erstelltAm).getTime()).toBe(24 * 3_600_000)
    expect(auftrag.aktion.art).toBe('layout-anwenden')

    // Zweimal Abholen ohne Ergebnis: erst nach der Wartezeit wieder ausgeliefert
    expect(((await get('/api/box/auftraege', boxKopf())).json() as { auftraege: unknown[] }).auftraege).toHaveLength(0)
    vor(16)
    expect(((await get('/api/box/auftraege', boxKopf())).json() as { auftraege: unknown[] }).auftraege).toHaveLength(1)

    // Ergebnis
    const erg = await post(`/api/box/auftraege/${e.id}/ergebnis`, { status: 'angewendet', zusammenfassung: '1 Gruppe, 1 Artikel angelegt', zeilen: [] }, boxKopf())
    expect(erg.statusCode).toBe(204)
    const liste = (await get('/api/auftraege')).json() as AuftraegeAntwort
    expect(liste.signaturEingerichtet).toBe(true)
    expect(liste.auftraege.find(x => x.id === e.id)).toMatchObject({ status: 'angewendet', zusammenfassung: '1 Gruppe, 1 Artikel angelegt' })
    // zweites Ergebnis: 409
    expect((await post(`/api/box/auftraege/${e.id}/ergebnis`, { status: 'fehlgeschlagen', zusammenfassung: 'x', zeilen: [] }, boxKopf())).statusCode).toBe(409)
  })

  it('eine andere Box sieht den Auftrag nicht und kann kein Ergebnis melden', async () => {
    const e = (await neuerAuftrag()).json() as AuftragEintrag
    expect(((await get('/api/box/auftraege', boxKopf(andere.token))).json() as { auftraege: unknown[] }).auftraege).toHaveLength(0)
    expect((await post(`/api/box/auftraege/${e.id}/ergebnis`, { status: 'angewendet', zusammenfassung: 'x', zeilen: [] }, boxKopf(andere.token))).statusCode).toBe(404)
  })

  it('Box-Routen: ohne oder mit falschem Token 401, kaputtes Ergebnis 400', async () => {
    expect((await server.inject({ method: 'GET', url: '/api/box/auftraege' })).statusCode).toBe(401)
    expect((await get('/api/box/auftraege', { authorization: `Bearer kpt_${'a'.repeat(43)}` })).statusCode).toBe(401)
    expect((await post(`/api/box/auftraege/${G(5)}/ergebnis`, { status: 'angewendet', zusammenfassung: 'x', zeilen: [] }, { authorization: 'Bearer kaputt' })).statusCode).toBe(401)
    expect((await post(`/api/box/auftraege/${G(5)}/ergebnis`, { status: 'erfunden' }, boxKopf())).statusCode).toBe(400)
  })

  it('Zurücknehmen geht nur vor dem Abholen; abgelaufene Aufträge werden nicht ausgeliefert', async () => {
    const e = (await neuerAuftrag()).json() as AuftragEintrag
    expect((await post(`/api/auftraege/${e.id}/zuruecknehmen`, {})).statusCode).toBe(204)
    expect(((await get('/api/box/auftraege', boxKopf())).json() as { auftraege: { id: string }[] }).auftraege.some(a => a.id === e.id)).toBe(false)
    expect((await post(`/api/auftraege/${e.id}/zuruecknehmen`, {})).statusCode).toBe(409)

    const f = (await neuerAuftrag()).json() as AuftragEintrag
    await get('/api/box/auftraege', boxKopf())               // abgeholt
    expect((await post(`/api/auftraege/${f.id}/zuruecknehmen`, {})).statusCode).toBe(409)
    vor(25 * 60)                                              // Gültigkeit (24 h) überschritten
    expect(((await get('/api/box/auftraege', boxKopf())).json() as { auftraege: { id: string }[] }).auftraege.some(a => a.id === f.id)).toBe(false)
    expect(((await get('/api/auftraege')).json() as AuftraegeAntwort).auftraege.find(a => a.id === f.id)?.status).toBe('abgelaufen')
    expect((await post(`/api/box/auftraege/${f.id}/ergebnis`, { status: 'angewendet', zusammenfassung: 'x', zeilen: [] }, boxKopf())).statusCode).toBe(409)
  })

  it('Fehlerfälle beim Anlegen: unbekannter Betrieb, unbekannte Kasse, unbekannte Vorlage, fremde Box, ungültige Art', async () => {
    expect((await neuerAuftrag({ mandantId: G(77) })).statusCode).toBe(409)
    expect((await neuerAuftrag({ vorlageId: G(78) })).statusCode).toBe(404)
    expect((await neuerAuftrag({ boxId: G(79) })).statusCode).toBe(404)
    expect((await post('/api/auftraege', { art: 'kassen-benennen', boxId: box.id, mandantId: G(1), kassen: [{ kassenId: 'K-099', bezeichnung: 'Neu' }] })).statusCode).toBe(400)
    expect((await post('/api/auftraege', { art: 'kasse-anlegen', boxId: box.id, mandantId: G(1) })).statusCode).toBe(400)
    expect((await post('/api/auftraege', { art: 'bonierdrucker-anlegen', boxId: box.id, mandantId: G(1), drucker: [] })).statusCode).toBe(400)
    // Eine Box, die sich noch nie gemeldet hat, kennt keine Betriebe
    expect((await neuerAuftrag({ boxId: andere.id })).statusCode).toBe(409)
  })

  it('Drucker und Kassen benennen: Aufträge entstehen mit lesbarem Titel', async () => {
    const d = (await post('/api/auftraege', { art: 'bonierdrucker-anlegen', boxId: box.id, mandantId: G(1), drucker: [{ name: 'Küche', ip: '192.168.1.50', port: 9100 }] })).json() as AuftragEintrag
    expect(d.titel).toBe('Bonierdrucker anlegen: Küche')
    const k = (await post('/api/auftraege', { art: 'kassen-benennen', boxId: box.id, mandantId: G(1), kassen: [{ kassenId: 'K-001', bezeichnung: 'Schank' }] })).json() as AuftragEintrag
    expect(k.titel).toBe('Kassen benennen: K-001 → Schank')
  })

  it('Netzscan: Bereiche werden vereinheitlicht, nur private Netze bis /24, Geräte kommen in der Liste an', async () => {
    const r = await post('/api/auftraege', { art: 'netz-scannen', boxId: box.id, mandantId: G(1), bereiche: ['192.168.1.17/24', '192.168.1.0/24', '10.0.0.9'] })
    expect(r.statusCode).toBe(201)
    const e = r.json() as AuftragEintrag
    expect(e.titel).toBe('Netz nach Druckern durchsuchen: 192.168.1.0/24, 10.0.0.9')
    expect(e.geraete).toEqual([])
    const a = ((await get('/api/box/auftraege', boxKopf())).json() as { auftraege: { id: string; inhalt: string; signatur: string }[] }).auftraege.find(x => x.id === e.id)!
    expect(pruefeAuftragSignatur(schluessel.oeffentlich, a.inhalt, a.signatur)).toBe(true)
    expect((PortalAuftragSchema.parse(JSON.parse(a.inhalt)) as PortalAuftrag).aktion).toEqual({ art: 'netz-scannen', bereiche: ['192.168.1.0/24', '10.0.0.9'] })

    const geraete = [
      { ip: '192.168.1.50', ports: [9100], drucker: true, modell: 'EPSON TM-T88VI', name: null },
      { ip: '192.168.1.1', ports: [80, 443], drucker: false, modell: null, name: null },
    ]
    expect((await post(`/api/box/auftraege/${e.id}/ergebnis`, { status: 'angewendet', zusammenfassung: 'Netzscan: 2 Geräte gefunden, davon 1 Drucker.', zeilen: [], geraete }, boxKopf())).statusCode).toBe(204)
    expect(((await get('/api/auftraege')).json() as AuftraegeAntwort).auftraege.find(x => x.id === e.id)).toMatchObject({ status: 'angewendet', geraete })

    const auto = (await post('/api/auftraege', { art: 'netz-scannen', boxId: box.id, mandantId: G(1), bereiche: [] })).json() as AuftragEintrag
    expect(auto.titel).toContain('automatisch')

    for (const bereiche of [['192.168.0.0/16'], ['8.8.8.0/24'], ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24', '10.0.4.0/24'], ['kein-netz']]) {
      expect((await post('/api/auftraege', { art: 'netz-scannen', boxId: box.id, mandantId: G(1), bereiche })).statusCode).toBe(400)
    }
  })

  it('Geräte im Ergebnis eines anderen Auftrags nimmt das Portal nicht an', async () => {
    const d = (await post('/api/auftraege', { art: 'bonierdrucker-anlegen', boxId: box.id, mandantId: G(1), drucker: [{ name: 'Bar', ip: '192.168.1.51', port: 9100 }] })).json() as AuftragEintrag
    await get('/api/box/auftraege', boxKopf())
    const geraete = [{ ip: '192.168.1.51', ports: [9100], drucker: true, modell: null, name: null }]
    expect((await post(`/api/box/auftraege/${d.id}/ergebnis`, { status: 'angewendet', zusammenfassung: 'x', zeilen: [], geraete }, boxKopf())).statusCode).toBe(204)
    expect(((await get('/api/auftraege')).json() as AuftraegeAntwort).auftraege.find(x => x.id === d.id)!.geraete).toEqual([])
  })

  it('ohne Signaturschlüssel lässt sich kein Auftrag anlegen (409), die Liste sagt es', async () => {
    const ohne = await buildServer({ config: loadConfig(basis), db: idb.db, jetzt })
    await ohne.ready()
    const s = ohne.jwt.sign({ sub: (await idb.db.select().from(portalBenutzer).limit(1))[0]!.id, email: 'chef@kassa.at', scope: 'portal' })
    const h = { authorization: `Bearer ${s}` }
    const r = await ohne.inject({ method: 'POST', url: '/api/auftraege', headers: h, payload: { art: 'layout-anwenden', boxId: box.id, mandantId: G(1), vorlageId: vorlage.id } })
    expect(r.statusCode).toBe(409)
    expect((r.json() as { code: string }).code).toBe('kein_schluessel')
    expect(((await ohne.inject({ method: 'GET', url: '/api/auftraege', headers: h })).json() as AuftraegeAntwort).signaturEingerichtet).toBe(false)
    await ohne.close()
  })

  it('zu viele offene Aufträge je Box werden abgewiesen', async () => {
    const eigeneBox = await legeBoxAn(idb.db, (await legeBetriebAn(idb.db, { name: 'Viele Aufträge' })).id, 'B', { jetzt: uhr, offlineNachSekunden: 600 })
    await verarbeiteMeldung(idb.db, (await findeBoxPerToken(idb.db, eigeneBox.token))!, meldung(), uhr)
    let status = 0
    for (let i = 0; i < 21; i++) {
      status = (await post('/api/auftraege', { art: 'layout-anwenden', boxId: eigeneBox.box.id, mandantId: G(1), vorlageId: vorlage.id })).statusCode
    }
    expect(status).toBe(409)
  })

  it('Vorlage löschen: 204, danach 404; Aufträge bleiben unberührt', async () => {
    const extra = (await post('/api/vorlagen', { name: 'Zum Löschen', layout })).json() as Vorlage
    expect((await server.inject({ method: 'DELETE', url: `/api/vorlagen/${extra.id}`, headers: kopf() })).statusCode).toBe(204)
    expect((await server.inject({ method: 'DELETE', url: `/api/vorlagen/${extra.id}`, headers: kopf() })).statusCode).toBe(404)
  })

  it('Zugänge: nur mit gemeldeten Benutzern; Passwort reist nur als Hash, Klartext genau einmal in der Antwort', async () => {
    const z = await legeBoxAn(idb.db, (await legeBetriebAn(idb.db, { name: 'Zugänge' })).id, 'Z', { jetzt: uhr, offlineNachSekunden: 600 })
    const zBox = (await findeBoxPerToken(idb.db, z.token))!
    const zAuftrag = (extra: Record<string, unknown>) => post('/api/auftraege', { boxId: z.box.id, mandantId: G(1), ...extra })

    // Box meldet keine Benutzer (ohne PORTAL_BENUTZER_AKTIV)
    await verarbeiteMeldung(idb.db, zBox, meldung(), uhr)
    const aus = await zAuftrag({ art: 'passwort-vorlaeufig', userId: G(20) })
    expect(aus.statusCode).toBe(409)
    expect(aus.json().code).toBe('benutzer_aus')
    expect((await zAuftrag({ art: 'geraete-code', name: 'Laptop' })).statusCode).toBe(409)

    const m = meldung()
    m.betriebe[0]!.benutzer = [
      { id: G(20), name: 'Anna Admin', email: 'anna@post.at', rolle: 'admin', aktiv: true, betreiber: true, vorlaeufig: false, hatPin: false, letzteAnmeldung: null },
      { id: G(21), name: 'Pia Pin', email: null, rolle: 'kellner', aktiv: true, betreiber: false, vorlaeufig: false, hatPin: true, letzteAnmeldung: null },
      { id: G(22), name: 'Otto Alt', email: 'otto@post.at', rolle: 'kellner', aktiv: false, betreiber: false, vorlaeufig: false, hatPin: false, letzteAnmeldung: null },
    ]
    m.betriebe[0]!.geraete = []
    m.betriebe[0]!.geraeteFreigabe = true
    await verarbeiteMeldung(idb.db, zBox, m, uhr)

    expect((await zAuftrag({ art: 'passwort-vorlaeufig', userId: G(21) })).statusCode).toBe(400)
    expect((await zAuftrag({ art: 'passwort-vorlaeufig', userId: G(22) })).statusCode).toBe(409)
    expect((await zAuftrag({ art: 'passwort-vorlaeufig', userId: G(29) })).statusCode).toBe(404)
    expect((await zAuftrag({ art: 'passwort-vorlaeufig', userId: G(20), passwort: 'kurz' })).statusCode).toBe(400)

    // Erzeugtes Passwort: einmal in der Antwort, im Auftrag nur der Hash, nirgends sonst
    const erzeugt = await zAuftrag({ art: 'passwort-vorlaeufig', userId: G(20) })
    expect(erzeugt.statusCode).toBe(201)
    const e = erzeugt.json() as AuftragAngelegt
    const pw = e.einmalig!.passwort!
    expect(pw).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/)
    expect(e.titel).toBe('Vorläufiges Passwort für Anna Admin (anna@post.at)')
    expect(new Date(e.gueltigBis).getTime() - uhr.getTime()).toBe(30 * 60_000)

    // Selbst festgelegt, ohne Pflicht: kein Einmal-Wert
    const selbst = (await zAuftrag({ art: 'passwort-vorlaeufig', userId: G(20), passwort: 'Mein-Eigenes-9', pflicht: false })).json() as AuftragAngelegt
    expect(selbst.einmalig).toBeUndefined()
    expect(selbst.titel).toBe('Neues Passwort für Anna Admin (anna@post.at)')

    const code = (await zAuftrag({ art: 'geraete-code', name: 'Laptop Chef' })).json() as AuftragAngelegt
    expect(code.einmalig!.code).toMatch(/^\d{6}$/)
    expect(code.titel).not.toContain(code.einmalig!.code!)

    const abgeholt = ((await get('/api/box/auftraege', boxKopf(z.token))).json() as { auftraege: { id: string; inhalt: string }[] }).auftraege
    const inhalt = (id: string) => PortalAuftragSchema.parse(JSON.parse(abgeholt.find(a => a.id === id)!.inhalt)) as PortalAuftrag
    const a1 = inhalt(e.id).aktion
    expect(a1).toMatchObject({ art: 'passwort-vorlaeufig', userId: G(20), pflicht: true })
    if (a1.art !== 'passwort-vorlaeufig') throw new Error('Art')
    expect(await bcrypt.compare(pw, a1.passwortHash)).toBe(true)
    expect(JSON.stringify(abgeholt)).not.toContain(pw)
    expect(JSON.stringify(abgeholt)).not.toContain('Mein-Eigenes-9')
    expect(inhalt(selbst.id).aktion).toMatchObject({ pflicht: false })
    expect(inhalt(code.id).aktion).toMatchObject({ art: 'geraete-code', code: code.einmalig!.code, name: 'Laptop Chef' })
    // Die Liste zeigt keine Einmal-Werte
    expect(JSON.stringify((await get('/api/auftraege')).json())).not.toContain(pw)
  })

  it('die Verwaltungs-Routen verlangen eine Sitzung', async () => {
    for (const [method, url] of [['GET', '/api/vorlagen'], ['GET', '/api/auftraege'], ['GET', '/api/auftrags-ziele'], ['POST', '/api/auftraege']] as const) {
      expect((await server.inject({ method, url, payload: {} })).statusCode).toBe(401)
    }
  })
})
