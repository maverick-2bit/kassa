/**
 * Archiv je Kasse gegen echtes PostgreSQL:
 * - RKSV-Aufträge anlegen (Sonderbeleg kurz gültig, DEP-Export), nur für gemeldete Kassen
 * - Sonderbeleg hochladen (einmal je Beleg, nur PDF), DEP-Export nur zu einem DEP-Auftrag DIESER Box, Prüfsumme
 * - Liste ohne Inhalt, Download mit Sitzung, abgelaufene DEP-Exporte werden weggeräumt
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import type { FastifyInstance } from 'fastify'
import type { ArchivBeleg, ArchivEintrag, AuftragEintrag, PortalMeldung } from '@kassa/shared'
import { loadConfig } from '../../src/config.js'
import { buildServer } from '../../src/server.js'
import { legeBenutzerAn } from '../../src/services/benutzer.service.js'
import { legeBetriebAn, legeBoxAn } from '../../src/services/verwaltung.service.js'
import { findeBoxPerToken, verarbeiteMeldung } from '../../src/services/meldung.service.js'
import { erzeugeSchluesselpaar } from '../../src/auth/auftrag-signatur.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let uhr = new Date('2026-12-16T08:00:00.000Z')
const jetzt = () => uhr
const schluessel = erzeugeSchluesselpaar()
const basis = { DATABASE_URL: 'postgresql://x:x@localhost:5432/x', PORTAL_JWT_SECRET: 'j'.repeat(40), PORTAL_MASTER_KEY: 'm'.repeat(40), NODE_ENV: 'test' }

const PDF = Buffer.from('%PDF-1.4\n% Testbeleg\n%%EOF\n', 'latin1')
const CODE = '_R1-AT1_K-001_1_2026-12-16T09:00:00_0,00_0,00_0,00_0,00_0,00_abc=_1a2b_xyz=_sig'

function meldung(): PortalMeldung {
  return {
    schema: 1, gesendetAm: uhr.toISOString(), version: '0.8.107', uptimeSek: 3600,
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

const beleg = (extra: Partial<ArchivBeleg> = {}): ArchivBeleg => ({
  mandantId: G(1), kassenId: 'K-001', belegId: G(50), belegTyp: 'Nullbeleg', belegNummer: 17,
  belegDatum: '2026-12-16T09:00:00.000Z', maschinenlesbarerCode: CODE, signaturAusgefallen: false, quelle: 'portal',
  pdf: PDF.toString('base64'), ...extra,
})

describe('Archiv (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let server: FastifyInstance
  let sitzung = ''
  let box: { id: string; token: string }
  let andere: { id: string; token: string }

  const kopf = () => ({ authorization: `Bearer ${sitzung}` })
  const boxKopf = (token = box.token) => ({ authorization: `Bearer ${token}` })
  const liste = async (q = '') => (await server.inject({ method: 'GET', url: `/api/archiv?boxId=${box.id}${q}`, headers: kopf() })).json() as ArchivEintrag[]
  const depHochladen = (auftragId: string, inhalt: Buffer, extra: Record<string, string> = {}, token = box.token) => server.inject({
    method: 'POST', url: '/api/box/archiv/dep', payload: inhalt,
    headers: {
      ...boxKopf(token), 'content-type': 'application/gzip', 'x-mandant-id': G(1), 'x-kassen-id': encodeURIComponent('K-001'),
      'x-auftrag-id': auftragId, 'x-dateiname': 'dep7_K-001_2026-12-16.json.gz', 'x-anzahl-belege': '42',
      'x-sha256': createHash('sha256').update(inhalt).digest('hex'), ...extra,
    },
  })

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
  }, 60_000)

  afterAll(async () => { await server.close(); await idb.zerstoeren() })

  it('RKSV-Aufträge: Sonderbeleg 30 Minuten gültig, DEP-Export mit Lauf-Zeit; unbekannte Kasse 400', async () => {
    const s = await server.inject({ method: 'POST', url: '/api/auftraege', headers: kopf(), payload: { art: 'sonderbeleg', boxId: box.id, mandantId: G(1), kassenId: 'K-001', beleg: 'Nullbeleg' } })
    expect(s.statusCode).toBe(201)
    const se = s.json() as AuftragEintrag
    expect(se).toMatchObject({ art: 'sonderbeleg', titel: 'Nullbeleg an Kasse K-001 (drucken)' })
    expect(new Date(se.gueltigBis).getTime() - uhr.getTime()).toBe(30 * 60_000)

    const d = await server.inject({ method: 'POST', url: '/api/auftraege', headers: kopf(), payload: { art: 'dep-export', boxId: box.id, mandantId: G(1), kassenId: 'K-001' } })
    expect(d.statusCode).toBe(201)
    expect((d.json() as AuftragEintrag).titel).toBe('DEP-Export: Kasse K-001')

    const x = await server.inject({ method: 'POST', url: '/api/auftraege', headers: kopf(), payload: { art: 'sonderbeleg', boxId: box.id, mandantId: G(1), kassenId: 'K-999', beleg: 'Monatsbeleg' } })
    expect(x.statusCode).toBe(400)
    expect(x.json()).toMatchObject({ code: 'kasse_unbekannt' })
    // aufräumen: sonst blockieren die offenen Aufträge spätere Tests nicht, aber der DEP-Test braucht einen eigenen
    for (const id of [se.id, (d.json() as AuftragEintrag).id]) {
      await server.inject({ method: 'POST', url: `/api/auftraege/${id}/zuruecknehmen`, headers: kopf() })
    }
  })

  it('Sonderbeleg: angenommen, Wiederholung ändert nichts, kein PDF → 400, ohne Token 401', async () => {
    expect((await server.inject({ method: 'POST', url: '/api/box/archiv/beleg', headers: boxKopf(), payload: beleg() })).statusCode).toBe(204)
    expect((await server.inject({ method: 'POST', url: '/api/box/archiv/beleg', headers: boxKopf(), payload: beleg({ belegNummer: 99 }) })).statusCode).toBe(204)
    const l = await liste()
    expect(l).toHaveLength(1)
    expect(l[0]).toMatchObject({ art: 'Nullbeleg', belegNummer: 17, quelle: 'portal', maschinenlesbarerCode: CODE, kassenId: 'K-001', aufbewahrenBis: null })
    expect(l[0]!.dateiname).toBe('K-001_2026-12-16_Nullbeleg_Nr17.pdf')
    expect(JSON.stringify(l)).not.toContain(PDF.toString('base64'))

    expect((await server.inject({ method: 'POST', url: '/api/box/archiv/beleg', headers: boxKopf(), payload: beleg({ belegId: G(51), pdf: Buffer.from('kein pdf').toString('base64') }) })).statusCode).toBe(400)
    expect((await server.inject({ method: 'POST', url: '/api/box/archiv/beleg', payload: beleg({ belegId: G(52) }) })).statusCode).toBe(401)
    expect((await server.inject({ method: 'POST', url: '/api/box/archiv/beleg', headers: boxKopf(), payload: { ...beleg(), belegTyp: 'Barzahlungsbeleg' } })).statusCode).toBe(400)
  })

  it('Download: PDF mit Sitzung, ohne Sitzung 401, unbekannt 404', async () => {
    const [e] = await liste()
    const r = await server.inject({ method: 'GET', url: `/api/archiv/${e!.id}/datei`, headers: kopf() })
    expect(r.statusCode).toBe(200)
    expect(r.headers['content-type']).toBe('application/pdf')
    expect(r.headers['content-disposition']).toBe('attachment; filename="K-001_2026-12-16_Nullbeleg_Nr17.pdf"')
    expect(r.rawPayload.equals(PDF)).toBe(true)
    expect((await server.inject({ method: 'GET', url: `/api/archiv/${e!.id}/datei` })).statusCode).toBe(401)
    expect((await server.inject({ method: 'GET', url: `/api/archiv/${G(999)}/datei`, headers: kopf() })).statusCode).toBe(404)
    expect((await server.inject({ method: 'GET', url: '/api/archiv', headers: kopf() })).statusCode).toBe(400)
  })

  it('DEP-Export: nur zu einem DEP-Auftrag dieser Box, Prüfsumme muss stimmen, 30 Tage aufbewahrt', async () => {
    const a = (await server.inject({ method: 'POST', url: '/api/auftraege', headers: kopf(), payload: { art: 'dep-export', boxId: box.id, mandantId: G(1), kassenId: 'K-001' } })).json() as AuftragEintrag
    const dep = gzipSync(Buffer.from(JSON.stringify({ 'Belege-Gruppe': [] })))

    // fremde Box, falscher Auftrag, falsche Prüfsumme, kein gzip
    expect((await depHochladen(a.id, dep, {}, andere.token)).statusCode).toBe(404)
    expect((await depHochladen(G(777), dep)).statusCode).toBe(404)
    expect((await depHochladen(a.id, dep, { 'x-sha256': 'a'.repeat(64) })).statusCode).toBe(400)
    const roh = Buffer.from('{"kein":"gzip"}')
    expect((await depHochladen(a.id, roh)).statusCode).toBe(400)

    const ok = await depHochladen(a.id, dep)
    expect(ok.statusCode).toBe(201)
    const e = (await liste()).find(x => x.art === 'dep7')!
    expect(e).toMatchObject({ anzahlBelege: 42, dateiname: 'dep7_K-001_2026-12-16.json.gz', groesse: dep.length })
    expect(new Date(e.aufbewahrenBis!).getTime() - uhr.getTime()).toBe(30 * 86_400_000)

    const r = await server.inject({ method: 'GET', url: `/api/archiv/${e.id}/datei`, headers: kopf() })
    expect(r.headers['content-type']).toBe('application/gzip')
    expect(r.rawPayload.equals(dep)).toBe(true)

    // Filter je Kasse
    expect(await liste('&kassenId=K-002')).toEqual([])
    expect((await liste(`&mandantId=${G(1)}&kassenId=K-001`)).length).toBe(2)

    // Nach 31 Tagen ist der Export weg, der Sonderbeleg bleibt
    uhr = new Date(uhr.getTime() + 31 * 86_400_000)
    const spaeter = await liste()
    expect(spaeter.map(x => x.art)).toEqual(['Nullbeleg'])
  })
})
