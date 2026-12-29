/**
 * Integrationstest: Wareneingang mit Lieferant und Rechnung, Lagerbuchungen und Seriennummern gegen echtes PostgreSQL.
 *
 *  - Wareneingang bucht Ware, Einkaufspreis und freiwillige Seriennummern ein; Storno nimmt alles zurück
 *  - Lieferung ohne (vollständige) Seriennummer nur ausdrücklich; vergessener Wareneingang gleicht sich beim Nachbuchen aus
 *  - Schwund, Bruch, Eigenverbrauch und Inventurdifferenz mit festgehaltenem Einkaufswert
 *  - Anfangsbestand lässt sich gefahrlos zweimal übernehmen
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import type { Artikel, Lagerbuchung, LiferscheinResponse, Seriennummer, SeriennummerTreffer, Wareneingang } from '@kassa/shared'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'
import { artikel } from '../../src/db/schema.js'

const EMAIL = 'admin@lagereinkauf.at'
const PASSWORT = 'lagereinkauf-passwort-123'
const foClient = {
  kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
  startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'ITEST-PW' }),
  kasseAusserBetriebNehmen: vi.fn(),
} as unknown as FinanzOnlineClient

describe('Lager und Einkauf (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let token: string
  let mandantId: string
  let kasseId: string
  let kundeId: string
  let lieferantId: string

  type M = 'GET' | 'POST' | 'PATCH' | 'PUT'
  const ruf = (method: M, url: string, payload?: object) =>
    srv.fastify.inject({ method, url: `/api${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) })
  const ok = async <T>(method: M, url: string, payload?: object): Promise<T> => {
    const res = await ruf(method, url, payload)
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300)
    return (res.body ? res.json() : undefined) as T
  }
  const fehler = async (status: number, method: M, url: string, payload?: object): Promise<string> => {
    const res = await ruf(method, url, payload)
    expect(res.statusCode, res.body).toBe(status)
    return JSON.stringify(res.json())
  }
  const neuerArtikel = async (bezeichnung: string, extra: object = {}): Promise<string> =>
    (await ok<Artikel>('POST', '/artikel', { bezeichnung, preisBruttoCent: 12000, mwstSatz: 'normal', ...extra })).id
  const stand = async (id: string) => (await idb.db.select().from(artikel).where(eq(artikel.id, id)))[0]!
  const serien = async (id: string) => (await ok<Seriennummer[]>('GET', `/seriennummern?artikelId=${id}`)).map(s => `${s.seriennummer}:${s.status}`)
  const position = (artikelId: string, menge: number) => ({ artikelId, bezeichnung: 'Gerät', menge, einzelpreisBreutto: 12000, mwstSatz: 'normal' })
  const liefere = (artikelId: string, menge: number, zuweisung?: object) => ({
    kasseId, kundeId, positionen: [position(artikelId, menge)],
    ...(zuweisung ? { serialZuweisungen: [{ positionIndex: 0, ...zuweisung }], seriennummernErfassen: true } : {}),
  })
  const eingang = (positionen: object[], extra: object = {}) => ({ lieferantId, datum: '2027-01-05', positionen, ...extra })

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, { finanzOnlineClient: foClient })
    const setup = await srv.fastify.inject({ method: 'POST', url: '/api/setup', payload: {
      firmenname: 'Lagertest GmbH', uid: 'ATU99999933', kassenId: 'LAGER-001',
      finanzOnline: { teilnehmerId: 'TID', benutzerkennung: 'BID', pin: 'PIN' }, umgebung: 'test',
      admin: { name: 'Lager Admin', email: EMAIL, passwort: PASSWORT },
    } })
    expect(setup.statusCode, setup.body).toBeLessThan(300)
    const login = (await srv.fastify.inject({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, passwort: PASSWORT } })).json()
    token = login.token; mandantId = login.mandant.id; kasseId = login.kassen[0].id
    await ok('PATCH', '/mandanten/module', { ...(await ok<object>('GET', '/mandanten/module')), modulAngeboteAktiv: true })
    kundeId     = (await ok<{ id: string }>('POST', '/kunden', { firma: 'Testkunde', nachname: 'Test' })).id
    lieferantId = (await ok<{ id: string }>('POST', '/lieferanten', { name: 'Großhandel Test' })).id
  }, 120_000)
  afterAll(async () => { await srv?.close(); await idb?.zerstoeren() })

  it('Wareneingang: Bestand, Einkaufspreis, Seriennummern, Zahlung; doppelte Rechnung wird abgelehnt', async () => {
    const id = await neuerArtikel('Drucker A', { seriennummernAktiv: true })
    const w  = await ok<Wareneingang>('POST', '/wareneingaenge', eingang(
      [{ artikelId: id, menge: 3, einkaufspreisCent: 5000, seriennummern: ['A1', 'A2'] }],
      { rechnungsnummer: 'RE-100', rechnungsdatum: '2027-01-04', rechnungsbetragCent: 18000, faelligAm: '2027-01-18' }))
    expect(w).toMatchObject({ nummer: 'WE2027001', lieferantName: 'Großhandel Test', warenwertCent: 15000, bezahltAm: null })
    expect(await stand(id)).toMatchObject({ lagerstandAktiv: true, lagerstandMenge: 3, einkaufspreisCent: 5000, lieferantId })
    expect(await serien(id)).toEqual(['A1:verfuegbar', 'A2:verfuegbar'])

    expect(await fehler(409, 'POST', '/wareneingaenge', eingang([{ artikelId: id, menge: 1 }], { rechnungsnummer: 're-100' }))).toContain('WE2027001')
    expect((await stand(id)).lagerstandMenge).toBe(3)
    expect(await fehler(409, 'POST', '/wareneingaenge', eingang([{ artikelId: id, menge: 1, seriennummern: ['A1'] }]))).toContain('A1')
    await fehler(400, 'POST', '/wareneingaenge', eingang([{ artikelId: id, menge: 1, seriennummern: ['X', 'Y'] }]))

    expect(await ok('PATCH', `/wareneingaenge/${w.id}`, { bezahltAm: '2027-01-10' })).toMatchObject({ bezahltAm: '2027-01-10', rechnungsnummer: 'RE-100' })
    expect(await ok('PATCH', `/wareneingaenge/${w.id}`, { bezahltAm: null })).toMatchObject({ bezahltAm: null })

    // Herkunft über die Suche
    const [t] = await ok<SeriennummerTreffer[]>('GET', '/seriennummern/suche?q=A1')
    expect(t!.wareneingang).toMatchObject({ nummer: 'WE2027001', lieferant: 'Großhandel Test', rechnungsnummer: 'RE-100', datum: '2027-01-05' })
  })

  it('Wareneingang stornieren: alles zurück, aber nicht, wenn ein Gerät schon weg ist', async () => {
    const id = await neuerArtikel('Drucker B', { seriennummernAktiv: true })
    const w  = await ok<Wareneingang>('POST', '/wareneingaenge', eingang([{ artikelId: id, menge: 2, einkaufspreisCent: 100, seriennummern: ['B1', 'B2'] }], { rechnungsnummer: 'RE-B' }))
    const ls = await ok<LiferscheinResponse>('POST', '/lieferscheine', liefere(id, 1, { seriennummern: ['B1'] }))
    expect(await fehler(409, 'POST', `/wareneingaenge/${w.id}/stornieren`)).toContain('B1')
    expect((await stand(id)).lagerstandMenge).toBe(1)
    await ok('POST', `/lieferscheine/${ls.id}/stornieren`)
    expect((await ok<Wareneingang>('POST', `/wareneingaenge/${w.id}/stornieren`)).storniertAm).not.toBeNull()
    expect((await stand(id)).lagerstandMenge).toBe(0)
    expect(await serien(id)).toEqual([])
    await fehler(409, 'POST', `/wareneingaenge/${w.id}/stornieren`)
    // Nach dem Storno ist dieselbe Rechnung wieder erfassbar
    await ok('POST', '/wareneingaenge', eingang([{ artikelId: id, menge: 2, seriennummern: ['B1'] }], { rechnungsnummer: 'RE-B' }))
  })

  it('Lieferung ohne Seriennummer nur ausdrücklich, auch gemischt; vergessener Wareneingang gleicht sich aus', async () => {
    const id = await neuerArtikel('Drucker C', { seriennummernAktiv: true, lagerstandAktiv: true, lagerstandMenge: 0 })
    await fehler(400, 'POST', '/lieferscheine', liefere(id, 2))
    await fehler(400, 'POST', '/lieferscheine', liefere(id, 2, { seriennummern: ['C1'] }))
    const ls = await ok<LiferscheinResponse>('POST', '/lieferscheine', liefere(id, 2, { seriennummern: ['C1'], ohneSeriennummer: true }))
    expect(ls.positionen[0]).toMatchObject({ seriennummern: ['C1'], ohneSeriennummer: 1 })
    expect((await stand(id)).lagerstandMenge).toBe(-2)
    // Der Artikel lässt sich mit negativem Bestand lesen und unverändert speichern
    expect((await ok<Artikel>('PUT', `/artikel/${id}`, { lagerstandMenge: -2, bezeichnung: 'Drucker C neu' })).lagerstandMenge).toBe(-2)

    const w = await ok<Wareneingang>('POST', '/wareneingaenge', eingang([{ artikelId: id, menge: 2, seriennummern: ['C1', 'C2'] }]))
    expect((await stand(id)).lagerstandMenge).toBe(0)
    expect(await serien(id)).toEqual(['C1:verkauft', 'C2:verfuegbar'])
    // Storno: die beim Liefern eingetippte Nummer bleibt beim Kunden
    await ok('POST', `/wareneingaenge/${w.id}/stornieren`)
    expect(await serien(id)).toEqual(['C1:verkauft'])
    await ok('POST', `/lieferscheine/${ls.id}/stornieren`)
    expect((await stand(id)).lagerstandMenge).toBe(0)

    const ganzOhne = await ok<LiferscheinResponse>('POST', '/lieferscheine', liefere(id, 1, { seriennummern: [], ohneSeriennummer: true }))
    expect(ganzOhne.positionen[0]!.ohneSeriennummer).toBe(1)
    // Nummer später nachtragen
    const nach = await ok<LiferscheinResponse>('PATCH', `/lieferscheine/${ganzOhne.id}`, { inhalt: {
      positionen: ganzOhne.positionen, serialZuweisungen: [{ positionIndex: 0, seriennummern: ['C9'] }], seriennummernErfassen: true } })
    expect(nach.positionen[0]).toMatchObject({ seriennummern: ['C9'] })
    expect(nach.positionen[0]!.ohneSeriennummer).toBeUndefined()
  })

  it('Barverkauf ohne Seriennummer nur ausdrücklich', async () => {
    const id = await neuerArtikel('Drucker D', { seriennummernAktiv: true })
    await ok('POST', '/seriennummern', { artikelId: id, seriennummern: ['D1'] })
    const beleg = (extra: object) => ({ kasseId, positionen: [{ artikelId: id, menge: 2, seriennummern: ['D1'], ...extra }], zahlung: { barCent: 24000, karteCent: 0, sonstigeCent: 0 } })
    await fehler(400, 'POST', '/belege/barzahlung', beleg({}))
    await ok('POST', '/belege/barzahlung', beleg({ ohneSeriennummer: true }))
    expect(await serien(id)).toEqual(['D1:verkauft'])
  })

  it('Schwund, Bruch, Eigenverbrauch: Wert bleibt fest, Storno bringt Ware und Nummer zurück', async () => {
    const id = await neuerArtikel('Drucker E', { seriennummernAktiv: true })
    await ok('POST', '/wareneingaenge', eingang([{ artikelId: id, menge: 5, einkaufspreisCent: 2000, seriennummern: ['E1'] }]))
    const b = await ok<Lagerbuchung>('POST', '/lagerbuchungen/abgang', { artikelId: id, art: 'bruch', menge: 2, datum: '2027-02-01', grund: 'Gefallen', seriennummern: ['E1'] })
    expect(b).toMatchObject({ menge: -2, bestandNachher: 3, einkaufspreisCent: 2000, wertCent: -4000, mwstSatz: 'normal', benutzer: 'Lager Admin' })
    expect(await serien(id)).toEqual(['E1:ausgebucht'])
    await ok('PUT', `/artikel/${id}`, { einkaufspreisCent: 9900 })
    await ok('POST', '/lagerbuchungen/abgang', { artikelId: id, art: 'eigenverbrauch', menge: 1, datum: '2027-02-28', einkaufspreisCent: 1500 })
    const liste = await ok<Lagerbuchung[]>('GET', `/lagerbuchungen?von=2027-02-01&bis=2027-02-28&artikelId=${id}`)
    expect(liste.map(l => [l.art, l.wertCent])).toEqual([['eigenverbrauch', -1500], ['bruch', -4000]])
    await fehler(409, 'POST', '/lagerbuchungen/abgang', { artikelId: id, art: 'schwund', menge: 1, datum: '2027-02-28', seriennummern: ['E1'] })
    expect((await stand(id)).lagerstandMenge).toBe(2)

    await ok('POST', `/lagerbuchungen/${b.id}/stornieren`)
    expect((await stand(id)).lagerstandMenge).toBe(4)
    expect(await serien(id)).toEqual(['E1:verfuegbar'])
    await fehler(409, 'POST', `/lagerbuchungen/${b.id}/stornieren`)
  })

  it('Einzelinventur und Komplettinventur buchen die Differenz mit Einkaufswert', async () => {
    const id = await neuerArtikel('Kabel F', { einkaufspreisCent: 300, lagerstandAktiv: true, lagerstandMenge: 10 })
    expect(await ok('POST', '/lagerbuchungen/korrektur', { artikelId: id, neuerBestand: 7, datum: '2027-03-01', grund: 'Nachgezählt' }))
      .toMatchObject({ art: 'korrektur', menge: -3, bestandNachher: 7, wertCent: -900 })
    await fehler(409, 'POST', '/lagerbuchungen/korrektur', { artikelId: id, neuerBestand: 7, datum: '2027-03-01' })

    const inv = await ok<{ id: string }>('POST', '/inventuren', {})
    await ok('PATCH', `/inventuren/${inv.id}/zaehlung`, { positionen: [{ artikelId: id, istMenge: 9 }] })
    await ok('POST', `/inventuren/${inv.id}/abschliessen`)
    await ok('PUT', `/artikel/${id}`, { einkaufspreisCent: 999 })
    const detail = await ok<{ positionen: { artikelId: string; einkaufspreisCent: number }[] }>('GET', `/inventuren/${inv.id}`)
    expect(detail.positionen.find(p => p.artikelId === id)!.einkaufspreisCent).toBe(300)
    expect((await ruf('GET', `/inventuren/${inv.id}/protokoll.csv`)).body).toContain('"Kabel F";7;9;2;3,00;27,00;6,00')
    const buchungen = await ok<Lagerbuchung[]>('GET', `/lagerbuchungen?artikelId=${id}`)
    const invBuchung = buchungen.find(b => b.art === 'inventur')!
    expect(invBuchung).toMatchObject({ menge: 2, bestandNachher: 9, wertCent: 600 })
    await fehler(409, 'POST', `/lagerbuchungen/${invBuchung.id}/stornieren`)

    // Bestand direkt am Artikel geändert
    await ok('PUT', `/artikel/${id}`, { lagerstandMenge: 4 })
    expect((await ok<Lagerbuchung[]>('GET', `/lagerbuchungen?artikelId=${id}`)).filter(b => b.art === 'korrektur').map(b => b.menge).sort()).toEqual([-3, -5])
  })

  it('Anfangsbestand: schaltet die Lagerführung ein, ein zweites Mal ändert nichts', async () => {
    const a = await neuerArtikel('Alt 1'), b = await neuerArtikel('Alt 2')
    const daten = { datum: '2027-01-01', positionen: [{ artikelId: a, menge: 4, einkaufspreisCent: 700 }, { artikelId: b, menge: 0 }] }
    expect(await ok('POST', '/lagerbuchungen/anfangsbestand', daten)).toEqual({ uebernommen: 2, uebersprungen: 0 })
    await ok('POST', '/lagerbuchungen/abgang', { artikelId: a, art: 'schwund', menge: 1, datum: '2027-01-02' })
    expect(await ok('POST', '/lagerbuchungen/anfangsbestand', daten)).toEqual({ uebernommen: 0, uebersprungen: 2 })
    expect(await stand(a)).toMatchObject({ lagerstandAktiv: true, lagerstandMenge: 3, einkaufspreisCent: 700 })
    expect(await stand(b)).toMatchObject({ lagerstandAktiv: true, lagerstandMenge: 0 })
  })

  it('Fremde Artikel und Lieferanten sind nicht erreichbar, gleichzeitige Eingänge bekommen eigene Nummern', async () => {
    const fremd = '00000000-0000-4000-8000-000000000001'
    const id = await neuerArtikel('Kabel G')
    await fehler(404, 'POST', '/wareneingaenge', eingang([{ artikelId: fremd, menge: 1 }]))
    await fehler(404, 'POST', '/wareneingaenge', { ...eingang([{ artikelId: id, menge: 1 }]), lieferantId: fremd })
    await fehler(404, 'POST', '/lagerbuchungen/abgang', { artikelId: fremd, art: 'schwund', menge: 1, datum: '2027-01-02' })
    const drei = await Promise.all([1, 2, 3].map(() => ok<Wareneingang>('POST', '/wareneingaenge', eingang([{ artikelId: id, menge: 1 }]))))
    expect(new Set(drei.map(w => w.nummer)).size).toBe(3)
    expect((await stand(id)).lagerstandMenge).toBe(3)
    expect(mandantId).toBeTruthy()
  })
})
