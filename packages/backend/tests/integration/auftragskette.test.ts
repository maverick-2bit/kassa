/**
 * Integrationstest: Angebot → Auftrag → Lieferschein(e) → Rechnung gegen echtes PostgreSQL.
 *
 *  - Nettopreise, Rabatt und Jahresnummern; Rechnung, offener Posten und Buchhaltung stimmen auf den Cent überein
 *  - Teillieferungen, Lieferstand, Lagerabgang und Seriennummern — und alles davon beim Storno zurück
 *  - Suche über alle Belege und nach Seriennummern
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import type { AuftragResponse, BelegSucheTreffer, LiferscheinResponse, SammelrechnungResponse, SeriennummerTreffer } from '@kassa/shared'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'
import { artikel, lieferscheine, mandanten } from '../../src/db/schema.js'
import { deuteBelegnummer } from '../../src/services/belegsuche.service.js'

const EMAIL = 'admin@auftragskette.at'
const PASSWORT = 'auftragskette-passwort-123'

const foClient = {
  kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
  startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'ITEST-PW' }),
  kasseAusserBetriebNehmen: vi.fn(),
} as unknown as FinanzOnlineClient

const JAHR = Number(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date()).slice(0, 4))

describe('Auftragskette (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let token: string
  let kasseId: string
  let kundeId: string
  let druckerId: string   // serialisiert + Lagerführung
  let kabelId: string     // Lagerführung

  const ruf = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object) =>
    srv.fastify.inject({ method, url: `/api${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) })
  const ok = async <T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object): Promise<T> => {
    const res = await ruf(method, url, payload)
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300)
    return res.json() as T
  }
  const lager = async (id: string) =>
    (await idb.db.select({ m: artikel.lagerstandMenge }).from(artikel).where(eq(artikel.id, id)))[0]!.m
  const seriennummern = async () =>
    Object.fromEntries((await ok<{ seriennummer: string; status: string }[]>('GET', `/seriennummern?artikelId=${druckerId}`)).map(s => [s.seriennummer, s.status]))

  const drucker = (menge: number) => ({ bezeichnung: 'Bondrucker', artikelId: druckerId, menge, einzelpreisBreutto: 0, einzelpreisNettoCent: 19990, mwstSatz: 'normal' })
  const kabel   = (menge: number) => ({ bezeichnung: 'Netzwerkkabel', artikelId: kabelId, menge, einzelpreisBreutto: 0, einzelpreisNettoCent: 333, mwstSatz: 'normal', rabattProzent: 25 })

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: foClient })
    const setup = await srv.fastify.inject({
      method: 'POST', url: '/api/setup',
      payload: {
        firmenname: 'Auftragskette Test GmbH', uid: 'ATU99999918', kassenId: 'KETTE-001',
        finanzOnline: { teilnehmerId: 'TID', benutzerkennung: 'BID', pin: 'PIN' },
        umgebung: 'test', admin: { name: 'Admin', email: EMAIL, passwort: PASSWORT },
      },
    })
    if (setup.statusCode !== 201) throw new Error(`Setup (${setup.statusCode}): ${setup.body}`)
    const login = (await srv.fastify.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, passwort: PASSWORT } })).json()
    token   = login.token
    kasseId = login.kassen[0].id

    await ok('PATCH', '/mandanten/stammdaten', { auftragNettoPreise: true, belegnummernFormat: 'jahr' })
    kundeId = (await ok<{ id: string }>('POST', '/kunden', { firma: 'Gasthaus Kette', ort: 'Judenburg' })).id
    const [m] = await idb.db.select({ id: mandanten.id }).from(mandanten).limit(1)
    const kategorieId = (await ok<{ id: string }>('POST', '/kategorien', { name: 'Hardware', farbe: 'blau', mandantId: m!.id })).id
    const neu = async (bezeichnung: string, serien: boolean) => (await ok<{ id: string }>('POST', '/artikel', {
      mandantId: m!.id, kategorieId, bezeichnung, preisBruttoCent: 1000, mwstSatz: 'normal',
      lagerstandAktiv: true, lagerstandMenge: 10, seriennummernAktiv: serien,
    })).id
    druckerId = await neu('Bondrucker', true)
    kabelId   = await neu('Netzwerkkabel', false)
  })

  afterAll(async () => {
    await srv?.close()
    await idb?.zerstoeren()
  })

  it('führt vom Angebot über Auftrag und Teillieferungen zu einer Rechnung mit Nettopreisen und Jahresnummern', async () => {
    const angebot = await ok<{ id: string; nummer: number; gesamtbetragCent: number }>('POST', '/angebote', { kasseId, kundeId, positionen: [drucker(2), kabel(3)] })
    expect(angebot.nummer).toBe(JAHR * 100000 + 1)
    // netto 2 × 199,90 + 3 × 3,33 − 25 % = 399,80 + 7,49 = 407,29 → + 20 % = 488,75
    expect(angebot.gesamtbetragCent).toBe(48875)

    const auftrag = await ok<AuftragResponse>('POST', '/kundenauftraege', { angebotId: angebot.id })
    expect(auftrag).toMatchObject({ status: 'offen', gesamtbetragCent: 48875, angebotNummer: angebot.nummer, geliefert: [0, 0] })
    expect(auftrag.positionen[0]!.artikelnummer).toBeTruthy()
    expect((await ruf('POST', '/kundenauftraege', { angebotId: angebot.id })).statusCode).toBe(409)
    expect((await ruf('POST', '/lieferscheine', { angebotId: angebot.id })).statusCode).toBe(409)
    expect((await ok<{ status: string }>('GET', `/angebote/${angebot.id}`)).status).toBe('angenommen')

    // Ohne Seriennummer keine Lieferung; eine unbekannte Nummer nur mit ausdrücklichem Erfassen
    const teil = { auftragId: auftrag.id, mengen: [{ positionIndex: 0, menge: 1 }, { positionIndex: 1, menge: 3 }] }
    expect((await ruf('POST', '/lieferscheine', teil)).statusCode).toBe(400)
    const mitSn = { ...teil, serialZuweisungen: [{ positionIndex: 0, seriennummern: ['TM-1001'] }] }
    expect((await ruf('POST', '/lieferscheine', mitSn)).statusCode).toBe(409)
    expect(await lager(kabelId)).toBe(10)

    const ls1 = await ok<LiferscheinResponse>('POST', '/lieferscheine', { ...mitSn, seriennummernErfassen: true })
    expect(ls1).toMatchObject({ auftragNummer: auftrag.nummer, angebotNummer: angebot.nummer, nummer: JAHR * 100000 + 1 })
    expect(ls1.positionen[0]!.seriennummern).toEqual(['TM-1001'])
    expect(await lager(druckerId)).toBe(9)
    expect(await lager(kabelId)).toBe(7)
    expect(await ok<AuftragResponse>('GET', `/kundenauftraege/${auftrag.id}`)).toMatchObject({ status: 'teilgeliefert', geliefert: [1, 3] })

    // Mehr als bestellt geht nicht, und ein teilgelieferter Auftrag bleibt, wie er ist
    expect((await ruf('POST', '/lieferscheine', { auftragId: auftrag.id, mengen: [{ positionIndex: 1, menge: 1 }] })).statusCode).toBe(409)
    expect((await ruf('PATCH', `/kundenauftraege/${auftrag.id}`, { positionen: [kabel(1)] })).statusCode).toBe(409)
    expect((await ruf('PATCH', `/kundenauftraege/${auftrag.id}`, { status: 'storniert' })).statusCode).toBe(409)

    // Rest ohne Mengenangabe; dieselbe Seriennummer ist vergeben
    const rest = (sn: string) => ({ auftragId: auftrag.id, seriennummernErfassen: true, serialZuweisungen: [{ positionIndex: 0, seriennummern: [sn] }] })
    expect((await ruf('POST', '/lieferscheine', rest('TM-1001'))).statusCode).toBe(409)
    const ls2 = await ok<LiferscheinResponse>('POST', '/lieferscheine', rest('TM-1002'))
    expect(ls2.positionen).toHaveLength(1)
    expect(await ok<AuftragResponse>('GET', `/kundenauftraege/${auftrag.id}`)).toMatchObject({ status: 'geliefert', geliefert: [2, 3] })
    expect((await ruf('POST', '/lieferscheine', { auftragId: auftrag.id })).statusCode).toBe(400)

    const sr = await ok<SammelrechnungResponse>('POST', '/sammelrechnungen', { lieferscheinIds: [ls1.id, ls2.id] })
    expect(sr).toMatchObject({ nummer: JAHR * 100000 + 1, gesamtbetragCent: 48875 })
    const posten = await ok<{ betragCent: number; notiz: string }[]>('GET', `/offene-posten?kundeId=${kundeId}`)
    expect(posten[0]).toMatchObject({ betragCent: 48875, notiz: `Rechnung R${JAHR}001` })

    const tag     = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date())
    const bericht = await ok<{ rechnungen: { bruttoCent: number; nettoCent: number; buchungen: { nummer: string }[] } }>('GET', `/berichte/umsatz?von=${tag}&bis=${tag}&gruppierung=tag`)
    expect(bericht.rechnungen).toMatchObject({ bruttoCent: 48875, nettoCent: 40729, buchungen: [{ nummer: `R${JAHR}001` }] })

    // Verrechnet: Der Lieferschein lässt sich erst nach dem Storno der Rechnung stornieren
    expect((await ruf('POST', `/lieferscheine/${ls1.id}/stornieren`)).statusCode).toBe(409)
    await ok('POST', `/sammelrechnungen/${sr.id}/stornieren`, {})
    await ok('POST', `/lieferscheine/${ls1.id}/stornieren`)
    expect(await lager(druckerId)).toBe(9)
    expect(await lager(kabelId)).toBe(10)
    expect(await seriennummern()).toEqual({ 'TM-1001': 'verfuegbar', 'TM-1002': 'verkauft' })
    expect(await ok<AuftragResponse>('GET', `/kundenauftraege/${auftrag.id}`)).toMatchObject({ status: 'teilgeliefert', geliefert: [1, 0] })
    // Storniert ist storniert: kein zweites Mal, nicht wieder öffnen, nicht verrechnen
    expect((await ruf('POST', `/lieferscheine/${ls1.id}/stornieren`)).statusCode).toBe(409)
    expect((await ruf('PATCH', `/lieferscheine/${ls1.id}`, { status: 'offen' })).statusCode).toBe(409)
    expect((await ruf('POST', '/sammelrechnungen', { lieferscheinIds: [ls1.id] })).statusCode).toBe(400)
  })

  it('Direkter Lieferschein: freie Position und Lagerartikel, Seriennummer doppelt oder in Teilmengen abgelehnt', async () => {
    const frei = { bezeichnung: 'Arbeitszeit', menge: 1.5, einheit: 'Std.', zusatz: 'Einrichtung vor Ort', einzelpreisBreutto: 0, einzelpreisNettoCent: 9500, mwstSatz: 'normal' }
    const vorher = await lager(kabelId)
    const ls = await ok<LiferscheinResponse>('POST', '/lieferscheine', { kasseId, kundeId, positionen: [frei, kabel(2)] })
    expect(ls.positionen[0]).toMatchObject({ einheit: 'Std.', zusatz: 'Einrichtung vor Ort', einzelpreisBreutto: 11400 })
    expect(ls.angebotId).toBeUndefined()
    expect(await lager(kabelId)).toBe(vorher! - 2)

    const senden = (menge: number, sns: string[]) => ruf('POST', '/lieferscheine', {
      kasseId, kundeId, positionen: [drucker(menge)], seriennummernErfassen: true, serialZuweisungen: [{ positionIndex: 0, seriennummern: sns }],
    })
    expect((await senden(2, ['X-1', 'X-1'])).statusCode).toBe(400)
    expect((await senden(1.5, ['X-1', 'X-2'])).statusCode).toBe(400)
    expect((await ruf('POST', '/lieferscheine', { kasseId, positionen: [frei] })).statusCode).toBe(400)   // ohne Kunde
    expect((await ruf('POST', '/lieferscheine', {})).statusCode).toBe(400)
    expect(await seriennummern()).not.toHaveProperty('X-1')   // nichts bleibt liegen
  })

  it('Zwei gleichzeitige Lieferungen desselben Auftrags liefern nicht doppelt', async () => {
    const a = await ok<AuftragResponse>('POST', '/kundenauftraege', { kasseId, kundeId, positionen: [kabel(2)] })
    const antworten = await Promise.all([1, 2, 3].map(() => ruf('POST', '/lieferscheine', { auftragId: a.id })))
    expect(antworten.filter(r => r.statusCode === 201)).toHaveLength(1)
    expect((await ok<AuftragResponse>('GET', `/kundenauftraege/${a.id}`)).geliefert).toEqual([2])
  })

  it('Auftrag ändern, abschließen, wieder öffnen und stornieren', async () => {
    const a = await ok<AuftragResponse>('POST', '/kundenauftraege', { kasseId, kundeId, positionen: [kabel(2)], notiz: 'telefonisch' })
    const neu = await ok<AuftragResponse>('PATCH', `/kundenauftraege/${a.id}`, { positionen: [kabel(4)] })
    expect(neu.positionen[0]!.menge).toBe(4)
    expect(neu.notiz).toBe('telefonisch')
    await ok('PATCH', `/kundenauftraege/${a.id}`, { status: 'abgeschlossen' })
    expect((await ruf('POST', '/lieferscheine', { auftragId: a.id })).statusCode).toBe(409)
    expect((await ok<AuftragResponse>('PATCH', `/kundenauftraege/${a.id}`, { status: 'offen' })).status).toBe('offen')
    await ok('PATCH', `/kundenauftraege/${a.id}`, { status: 'storniert' })
    expect((await ruf('PATCH', `/kundenauftraege/${a.id}`, { status: 'offen' })).statusCode).toBe(409)
  })

  it('Alter Brutto-Lieferschein und neuer Netto-Lieferschein: die Rechnung rechnet einheitlich netto', async () => {
    await ok('PATCH', '/mandanten/stammdaten', { auftragNettoPreise: false })
    const pos = (n: number) => ({ bezeichnung: 'Service', menge: n, einzelpreisBreutto: 1999, mwstSatz: 'normal' })
    const alt = await ok<LiferscheinResponse>('POST', '/lieferscheine', { kasseId, kundeId, positionen: [pos(3)] })
    expect(alt.positionen[0]).not.toHaveProperty('einzelpreisNettoCent')
    await ok('PATCH', '/mandanten/stammdaten', { auftragNettoPreise: true })
    const neu = await ok<LiferscheinResponse>('POST', '/lieferscheine', { kasseId, kundeId, positionen: [pos(1)] })
    const sr  = await ok<SammelrechnungResponse>('POST', '/sammelrechnungen', { lieferscheinIds: [alt.id, neu.id] })
    expect(sr.lieferscheine.flatMap(l => l.positionen).every(p => p.einzelpreisNettoCent === 1666)).toBe(true)
    expect(sr.gesamtbetragCent).toBe(6664 + 1333)
    const [gespeichert] = await idb.db.select({ p: lieferscheine.positionen }).from(lieferscheine).where(eq(lieferscheine.id, alt.id))
    expect(gespeichert!.p).toMatchObject([{ einzelpreisNettoCent: 1666 }])
  })

  it('Suche: Nummer, Kunde, Artikel, Zusatztext und Seriennummer über alle Belegarten', async () => {
    const suche = async (q: string) => (await ok<BelegSucheTreffer[]>('GET', `/auftragsbelege/suche?q=${encodeURIComponent(q)}`))
    expect((await suche('TM-1002')).map(t => t.art).sort()).toEqual(['lieferschein', 'rechnung'])
    expect((await suche('kette')).length).toBeGreaterThan(5)
    expect((await suche('vor ort')).map(t => t.art)).toEqual(['lieferschein'])
    expect((await suche(`R${JAHR}001`)).map(t => [t.art, t.status])).toEqual([['rechnung', 'storniert']])
    expect((await suche(`AB${JAHR}001`)).map(t => t.art)).toEqual(['auftrag'])
    expect(await suche('100%_')).toEqual([])
    expect(await suche('x')).toEqual([])

    const sn = async (q: string) => ok<SeriennummerTreffer[]>('GET', `/seriennummern/suche?q=${q}`)
    const [treffer] = await sn('1002')
    expect(treffer).toMatchObject({ seriennummer: 'TM-1002', status: 'verkauft', artikel: 'Bondrucker', kunde: 'Gasthaus Kette', lieferschein: { nummer: JAHR * 100000 + 2 } })
    expect(treffer!.rechnung).toBeUndefined()   // die Rechnung dazu ist storniert
    expect(await sn('1001')).toMatchObject([{ status: 'verfuegbar' }])
  })

  it('Zurück auf laufende Nummern: Jahresnummern stören den alten Kreis nicht', async () => {
    await ok('PATCH', '/mandanten/stammdaten', { belegnummernFormat: 'laufend' })
    const a = await ok<{ nummer: number }>('POST', '/angebote', { kasseId, positionen: [kabel(1)] })
    expect(a.nummer).toBe(1)
  })

  it('ändert ein Angebot, solange kein Auftrag oder Lieferschein daraus entstanden ist', async () => {
    await ok('PATCH', '/mandanten/stammdaten', { auftragNettoPreise: true, belegnummernFormat: 'jahr' })
    type A = { id: string; nummer: number; gesamtbetragCent: number; status: string; gueltigBis?: string; notiz?: string; kunde?: { id: string }; positionen: unknown[]; auftrag?: { id: string; nummer: number } }
    const a = await ok<A>('POST', '/angebote', { kasseId, kundeId, positionen: [kabel(1)], gueltigBis: '2030-01-31', notiz: 'alt' })
    const anderer = (await ok<{ id: string }>('POST', '/kunden', { firma: 'Anderer Kunde' })).id
    // 1 × 199,90 + 2 × 3,33 − 25 % = 199,90 + 5,00 = 204,90 (auf den Cent) → + 20 % = 245,88
    const neu = await ok<A>('PATCH', `/angebote/${a.id}`, { kundeId: anderer, positionen: [drucker(1), kabel(2)], gueltigBis: null, notiz: null })
    expect(neu).toMatchObject({ nummer: a.nummer, gesamtbetragCent: 24588, kunde: { id: anderer } })
    expect(neu.positionen).toHaveLength(2)
    expect(neu).not.toHaveProperty('gueltigBis')
    expect(neu).not.toHaveProperty('notiz')
    expect((await ruf('PATCH', `/angebote/${a.id}`, { positionen: [] })).statusCode).toBe(400)
    expect((await ruf('PATCH', `/angebote/${a.id}`, { kundeId: a.id })).statusCode).toBe(404)

    // Mit Auftrag gesperrt (Status geht weiter), nach dessen Storno wieder frei
    const auftrag = await ok<AuftragResponse>('POST', '/kundenauftraege', { angebotId: a.id })
    const gesperrt = await ruf('PATCH', `/angebote/${a.id}`, { positionen: [kabel(1)] })
    expect(gesperrt.statusCode).toBe(409)
    expect(gesperrt.json().fehler).toContain('Auftrag')
    expect((await ok<A[]>('GET', '/angebote')).find(x => x.id === a.id)!.auftrag).toEqual({ id: auftrag.id, nummer: auftrag.nummer })
    await ok('PATCH', `/angebote/${a.id}`, { status: 'offen' })
    await ok('PATCH', `/kundenauftraege/${auftrag.id}`, { status: 'storniert' })
    expect(await ok<A>('PATCH', `/angebote/${a.id}`, { positionen: [kabel(4)] })).not.toHaveProperty('auftrag')

    // Lieferschein direkt aus dem Angebot: liefert den geänderten Inhalt und sperrt ebenso
    const ls = await ok<LiferscheinResponse>('POST', '/lieferscheine', { angebotId: a.id })
    expect(ls.positionen).toMatchObject([{ menge: 4 }])
    expect((await ruf('PATCH', `/angebote/${a.id}`, { positionen: [kabel(1)] })).statusCode).toBe(409)
    await ok('POST', `/lieferscheine/${ls.id}/stornieren`)
    await ok('PATCH', `/angebote/${a.id}`, { positionen: [kabel(1)] })
  })
})

describe('Belegnummer aus der Suche lesen', () => {
  it('versteht Kürzel, laufende und Jahresnummern', () => {
    expect(deuteBelegnummer('R2027001', 'rechnung')).toBe(202700001)
    expect(deuteBelegnummer('r2027001', 'lieferschein')).toBeNull()
    expect(deuteBelegnummer('2027015', 'lieferschein')).toBe(202700015)
    expect(deuteBelegnummer('SR-0012', 'rechnung')).toBe(12)
    expect(deuteBelegnummer('12', 'angebot')).toBe(12)
    expect(deuteBelegnummer('A-0012', 'auftrag')).toBeNull()
    expect(deuteBelegnummer('Gasthaus', 'rechnung')).toBeNull()
    expect(deuteBelegnummer('9999999999', 'rechnung')).toBeNull()
  })
})
