import { describe, it, expect, vi } from 'vitest'
import type { AuftragEintrag, AuftragZiel, BetriebUebersicht, BoxKurz, BoxStatus, Uebersicht } from '@kassa/shared'
import { ApiError, erstelleClient } from './api'
import {
  auftragStand, druckerZeilenAus, geaenderteKassen, geraetBeschreibung, istUnterwegs, laesstSichZuruecknehmen, leseLayoutDatei, portName,
  pruefeBereiche, pruefeDrucker, zielName,
} from './auftraege'
import { filtereBetriebe, passtZumFilter, sortiereNachDringlichkeit } from './filter'
import { tokenGekuerzt, umgebungsZeilen } from './token'
import { datum, datumZeit, gb, laufzeit, vorZeit } from './zeit'

const JETZT = new Date('2026-12-02T12:00:00.000Z')
const vor = (sek: number) => new Date(JETZT.getTime() - sek * 1000).toISOString()
const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('Zeitangaben', () => {
  it('vorZeit: gerade eben, Minuten, Stunden, Tage, Einzahl/Mehrzahl', () => {
    expect(vorZeit(null, JETZT)).toBe('noch nie')
    expect(vorZeit('kein-datum', JETZT)).toBe('unbekannt')
    expect(vorZeit(vor(10), JETZT)).toBe('gerade eben')
    expect(vorZeit(vor(-30), JETZT)).toBe('gerade eben') // Uhr der Box geht etwas vor
    expect(vorZeit(vor(60), JETZT)).toBe('vor 1 Minute')
    expect(vorZeit(vor(5 * 60), JETZT)).toBe('vor 5 Minuten')
    expect(vorZeit(vor(3600), JETZT)).toBe('vor 1 Stunde')
    expect(vorZeit(vor(3 * 3600), JETZT)).toBe('vor 3 Stunden')
    expect(vorZeit(vor(86_400), JETZT)).toBe('vor 1 Tag')
    expect(vorZeit(vor(2 * 86_400), JETZT)).toBe('vor 2 Tagen')
  })

  it('Datum in Wiener Zeit', () => {
    expect(datumZeit('2026-12-02T12:05:00.000Z')).toMatch(/02\.12\.26|2\.12\.2026/)
    expect(datumZeit('2026-12-02T12:05:00.000Z')).toContain('13:05') // MEZ = UTC+1
    expect(datumZeit(null)).toBe('—')
    expect(datumZeit('quatsch')).toBe('—')
    expect(datum(null)).toBe('—')
    expect(datum('2026-12-02T12:05:00.000Z')).toMatch(/2\.12\./)
  })

  it('Laufzeit und Gigabyte', () => {
    expect(laufzeit(45)).toBe('45 Sek')
    expect(laufzeit(3 * 60)).toBe('3 Min')
    expect(laufzeit(3 * 3600 + 12 * 60)).toBe('3 Std 12 Min')
    expect(laufzeit(26 * 3600)).toBe('1 Tag 2 Std')
    expect(laufzeit(3 * 86_400)).toBe('3 Tage 0 Std')
    expect(laufzeit(-5)).toBe('0 Sek')
    expect(gb(60)).toBe('60,0 GB')
    expect(gb(1.234)).toBe('1,2 GB')
    expect(gb(null)).toBe('—')
  })
})

// ---------------------------------------------------------------------------

const box = (id: number, name: string, status: BoxStatus): BoxKurz => ({ id: G(id), name, aktiv: true, status, gruende: [], zuletztGesehen: null, version: null })
const betrieb = (id: number, name: string, status: BoxStatus, boxen: BoxKurz[], notiz: string | null = null): BetriebUebersicht =>
  ({ id: G(id), name, notiz, aktiv: true, module: [], status, boxen })
const uebersicht = (betriebe: BetriebUebersicht[]): Uebersicht =>
  ({ betriebe, zusammenfassung: { boxen: 0, ok: 0, warnung: 0, kritisch: 0, offline: 0, neu: 0 } })

describe('Filter und Sortierung', () => {
  const u = uebersicht([
    betrieb(1, 'Gasthaus Zur Post', 'warnung', [box(11, 'Hauptkassa', 'ok'), box(12, 'Zweitkassa', 'warnung')], 'Stammkunde'),
    betrieb(2, 'Café Mitte', 'ok', [box(21, 'Kassa 1', 'ok')]),
    betrieb(3, 'Neuer Betrieb', 'ok', []),
    betrieb(4, 'Pizzeria Roma', 'offline', [box(41, 'Kassa', 'offline')]),
  ])

  it('Statusfilter „problem" fasst warnung, kritisch und offline zusammen', () => {
    expect(passtZumFilter('warnung', 'problem')).toBe(true)
    expect(passtZumFilter('kritisch', 'problem')).toBe(true)
    expect(passtZumFilter('offline', 'problem')).toBe(true)
    expect(passtZumFilter('ok', 'problem')).toBe(false)
    expect(passtZumFilter('neu', 'problem')).toBe(false)
    expect(passtZumFilter('neu', 'alle')).toBe(true)
  })

  it('ohne Filter bleibt alles, auch ein Betrieb ohne Box', () => {
    expect(filtereBetriebe(u, { status: 'alle', suche: '' }).map(b => b.name)).toEqual(['Gasthaus Zur Post', 'Café Mitte', 'Neuer Betrieb', 'Pizzeria Roma'])
  })

  it('Statusfilter zeigt nur noch passende Boxen; Betriebe ohne passende Box fallen weg', () => {
    const r = filtereBetriebe(u, { status: 'problem', suche: '' })
    expect(r.map(b => b.name)).toEqual(['Gasthaus Zur Post', 'Pizzeria Roma'])
    expect(r[0]!.boxen.map(b => b.name)).toEqual(['Zweitkassa'])
    expect(filtereBetriebe(u, { status: 'ok', suche: '' }).map(b => b.name)).toEqual(['Gasthaus Zur Post', 'Café Mitte'])
  })

  it('Suche in Betriebsname, Notiz und Boxname, ohne Rücksicht auf Groß-/Kleinschreibung', () => {
    expect(filtereBetriebe(u, { status: 'alle', suche: 'POST' }).map(b => b.name)).toEqual(['Gasthaus Zur Post'])
    expect(filtereBetriebe(u, { status: 'alle', suche: 'stammkunde' }).map(b => b.name)).toEqual(['Gasthaus Zur Post'])
    expect(filtereBetriebe(u, { status: 'alle', suche: '  café ' }).map(b => b.name)).toEqual(['Café Mitte'])
    expect(filtereBetriebe(u, { status: 'alle', suche: 'nichts-davon' })).toEqual([])
  })

  it('trifft der Betrieb, bleiben alle Boxen; trifft nur eine Box, bleibt nur sie', () => {
    expect(filtereBetriebe(u, { status: 'alle', suche: 'gasthaus' })[0]!.boxen).toHaveLength(2)
    const nurBox = filtereBetriebe(u, { status: 'alle', suche: 'zweitkassa' })
    expect(nurBox.map(b => b.name)).toEqual(['Gasthaus Zur Post'])
    expect(nurBox[0]!.boxen.map(b => b.name)).toEqual(['Zweitkassa'])
  })

  it('Sortierung: dringendste zuerst (offline > kritisch > warnung > neu > ok), dann nach Name; verändert die Eingabe nicht', () => {
    const vorher = JSON.stringify(u)
    const s = sortiereNachDringlichkeit(u.betriebe)
    expect(s.map(b => b.name)).toEqual(['Pizzeria Roma', 'Gasthaus Zur Post', 'Café Mitte', 'Neuer Betrieb'])
    expect(s[1]!.boxen.map(b => b.name)).toEqual(['Zweitkassa', 'Hauptkassa'])
    expect(JSON.stringify(u)).toBe(vorher)
  })
})

// ---------------------------------------------------------------------------

describe('API-Client', () => {
  const antwort = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status })

  function client(fetchFn: typeof fetch, token: string | null = 'sitzung') {
    const beiAbgemeldet = vi.fn()
    return { api: erstelleClient({ fetchFn, holeToken: () => token, beiAbgemeldet }), beiAbgemeldet }
  }

  it('schickt die Sitzung als Bearer-Token und den Body als JSON', async () => {
    const fetchFn = vi.fn().mockResolvedValue(antwort(201, { id: G(1) }))
    const { api } = client(fetchFn as unknown as typeof fetch)
    await expect(api.betriebAnlegen({ name: 'X' })).resolves.toEqual({ id: G(1) })
    expect(fetchFn).toHaveBeenCalledWith('/api/betriebe', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer sitzung' }, body: JSON.stringify({ name: 'X' }),
    })
  })

  it('204 liefert nichts', async () => {
    const { api } = client(vi.fn().mockResolvedValue(antwort(204)) as unknown as typeof fetch)
    await expect(api.boxAendern(G(1), { aktiv: false })).resolves.toBeUndefined()
  })

  it('Fehler werden zu ApiError mit Meldung und Code des Servers', async () => {
    const { api } = client(vi.fn().mockResolvedValue(antwort(409, { fehler: 'Es gibt schon einen Betrieb mit diesem Namen.' })) as unknown as typeof fetch)
    const err = await api.betriebAnlegen({ name: 'X' }).catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 409, message: 'Es gibt schon einen Betrieb mit diesem Namen.' })

    const { api: a2 } = client(vi.fn().mockResolvedValue(antwort(401, { fehler: 'Bitte Code eingeben.', code: 'code_erforderlich' })) as unknown as typeof fetch, null)
    expect(await a2.anmelden('a@b.at', 'x').catch(e => e)).toMatchObject({ status: 401, code: 'code_erforderlich' })
  })

  it('Antwort ohne JSON (Proxy-Fehlerseite) → allgemeine Meldung mit Status', async () => {
    const { api } = client(vi.fn().mockResolvedValue(antwort(502, '<html>Bad Gateway</html>')) as unknown as typeof fetch)
    expect(await api.uebersicht().catch(e => e)).toMatchObject({ status: 502, message: 'Anfrage fehlgeschlagen (HTTP 502).' })
  })

  it('Netzfehler → verständliche Meldung, Status 0', async () => {
    const { api } = client(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch)
    expect(await api.uebersicht().catch(e => e)).toMatchObject({ status: 0, message: expect.stringContaining('nicht erreichbar') })
  })

  it('401 auf einer Sitzungs-Anfrage meldet ab; bei der Anmeldung und mit Einrichtungs-Token nicht', async () => {
    const f = vi.fn().mockResolvedValue(antwort(401, { fehler: 'Authentifizierung erforderlich' })) as unknown as typeof fetch
    const { api, beiAbgemeldet } = client(f)
    await api.uebersicht().catch(() => {})
    expect(beiAbgemeldet).toHaveBeenCalledTimes(1)

    await api.anmelden('a@b.at', 'falsch').catch(() => {})      // falsches Passwort ist keine Abmeldung
    await api.totpEinrichten('einrichtungs-token').catch(() => {}) // abgelaufenes Einrichtungs-Token auch nicht
    expect(beiAbgemeldet).toHaveBeenCalledTimes(1)
  })

  it('Anmeldung schickt kein Token mit; der Code nur, wenn vorhanden', async () => {
    // Jede Antwort neu erzeugen: der Inhalt eines Response lässt sich nur einmal lesen
    const f = vi.fn().mockImplementation(() => Promise.resolve(antwort(200, { status: 'angemeldet' })))
    const { api } = client(f as unknown as typeof fetch)
    await api.anmelden('a@b.at', 'pw')
    await api.anmelden('a@b.at', 'pw', '123456')
    expect(f.mock.calls[0]![1].headers.authorization).toBeUndefined()
    expect(JSON.parse(f.mock.calls[0]![1].body)).toEqual({ email: 'a@b.at', passwort: 'pw' })
    expect(JSON.parse(f.mock.calls[1]![1].body)).toEqual({ email: 'a@b.at', passwort: 'pw', code: '123456' })
  })
})

describe('Token-Anleitung', () => {
  it('Zeilen für die .env der Box (ohne doppelten Schrägstrich)', () => {
    expect(umgebungsZeilen('https://portal.example.at/', 'kpt_abc')).toBe('PORTAL_URL=https://portal.example.at\nPORTAL_TOKEN=kpt_abc')
  })

  it('gekürztes Token zeigt nie das ganze', () => {
    const t = 'kpt_' + 'A'.repeat(43)
    expect(tokenGekuerzt(t)).toBe('kpt_AAA…AAAA')
    expect(tokenGekuerzt(t)).not.toContain('A'.repeat(10))
    expect(tokenGekuerzt('kurz')).toBe('kurz')
  })
})

// ---------------------------------------------------------------------------
import type { Alarm, AlarmeAntwort } from '@kassa/shared'
import { alarmStand, zaehleOffene, zaehlerText } from './alarme'

const alarm = (o: Partial<Alarm> = {}): Alarm => ({
  id: G(1), boxId: G(2), boxName: 'Hauptkassa', betriebId: G(3), betriebName: 'Gasthaus Zur Post', code: 'db', ziel: null, stufe: 'kritisch',
  text: 'Die Datenbank der Box ist nicht erreichbar.', erkanntAm: vor(3600), ausgeloestAm: vor(3500), quittiertAm: null, quittiertVon: null, behobenAm: null, ...o,
})
const antwort = (offen: Alarm[]): AlarmeAntwort => ({ offen, behoben: [], kanaele: { email: true, push: false } })

describe('Alarme — Darstellung', () => {
  it('zählt offene Alarme nach Stufe und Quittierung; ohne Daten alles 0', () => {
    expect(zaehleOffene(undefined)).toEqual({ kritisch: 0, warnung: 0, unquittiert: 0, gesamt: 0 })
    const z = zaehleOffene(antwort([alarm(), alarm({ stufe: 'warnung' }), alarm({ quittiertAm: vor(60) })]))
    expect(z).toEqual({ kritisch: 2, warnung: 1, unquittiert: 2, gesamt: 3 })
  })

  it('Zähler-Text', () => {
    expect(zaehlerText({ kritisch: 0, warnung: 0, unquittiert: 0, gesamt: 0 })).toBe('keine')
    expect(zaehlerText({ kritisch: 0, warnung: 2, unquittiert: 2, gesamt: 2 })).toBe('2')
    expect(zaehlerText({ kritisch: 1, warnung: 2, unquittiert: 3, gesamt: 3 })).toBe('3 (1 kritisch)')
  })

  it('Stand: gemeldet, in Beobachtung, quittiert, behoben', () => {
    expect(alarmStand(alarm(), JETZT)).toBe('erkannt vor 1 Stunde · gemeldet vor 58 Minuten')
    expect(alarmStand(alarm({ ausgeloestAm: null, stufe: 'warnung' }), JETZT)).toContain('noch nicht gemeldet')
    expect(alarmStand(alarm({ quittiertAm: vor(600), quittiertVon: 'chef@kassa.at' }), JETZT)).toContain('quittiert von chef@kassa.at vor 10 Minuten')
    expect(alarmStand(alarm({ behobenAm: vor(300) }), JETZT)).toBe('behoben vor 5 Minuten (bestand seit 1 Stunde)')
  })
})

// ---------------------------------------------------------------------------
// Einrichtung: Vorlagen und Aufträge
// ---------------------------------------------------------------------------

const eintrag = (o: Partial<AuftragEintrag> = {}): AuftragEintrag => ({
  id: G(1), boxId: G(2), boxName: 'Hauptkassa', betriebName: 'Gasthaus Zur Post GmbH', mandantName: 'Gasthaus Zur Post', mandantId: G(3),
  art: 'layout-anwenden', titel: 'Layout „Standard"', status: 'offen', erstelltAm: vor(300), gueltigBis: vor(-3600),
  abgeholtAm: null, erledigtAm: null, zusammenfassung: null, zeilen: [], geraete: [], ...o,
})
const ziel: AuftragZiel = {
  boxId: G(2), boxName: 'Hauptkassa', betriebName: 'Gasthaus Zur Post GmbH', mandantId: G(3), mandantName: 'Gasthaus Zur Post',
  kassen: [{ kassenId: 'K-001', bezeichnung: 'Schank' }, { kassenId: 'K-002', bezeichnung: null }],
}
const layoutDatei = { gruppen: [{ name: 'Getränke', farbe: '#2563eb', artikel: [{ name: 'Bier', preisCent: 420, mwst: 0.2, slot: 1 }], untergruppen: [] }], favoriten: [] }

describe('Aufträge — Darstellung', () => {
  it('Stand je Status', () => {
    expect(auftragStand(eintrag(), JETZT)).toBe('angelegt vor 5 Minuten · die Box holt ihn beim nächsten Abruf')
    expect(auftragStand(eintrag({ status: 'abgeholt', abgeholtAm: vor(60) }), JETZT)).toBe('abgeholt vor 1 Minute · Ergebnis steht noch aus')
    expect(auftragStand(eintrag({ status: 'angewendet', erledigtAm: vor(3600) }), JETZT)).toBe('ausgeführt vor 1 Stunde')
    expect(auftragStand(eintrag({ status: 'abgelehnt', erledigtAm: vor(120) }), JETZT)).toBe('von der Box abgelehnt vor 2 Minuten')
    expect(auftragStand(eintrag({ status: 'abgelaufen' }), JETZT)).toContain('nie ausgeführt')
  })

  it('zurücknehmen nur vor dem Abholen; „unterwegs" sind offen und abgeholt', () => {
    expect(laesstSichZuruecknehmen(eintrag())).toBe(true)
    expect(laesstSichZuruecknehmen(eintrag({ status: 'abgeholt' }))).toBe(false)
    expect(laesstSichZuruecknehmen(eintrag({ status: 'angewendet' }))).toBe(false)
    expect(istUnterwegs('offen') && istUnterwegs('abgeholt')).toBe(true)
    expect(istUnterwegs('angewendet') || istUnterwegs('abgelaufen')).toBe(false)
  })

  it('Zielname nennt Betrieb auf der Box, Box und Kunde', () => {
    expect(zielName(ziel)).toBe('Gasthaus Zur Post — Hauptkassa (Gasthaus Zur Post GmbH)')
  })
})

describe('Layout-Datei lesen', () => {
  it('das Layout selbst und die Antwort des Layout-Exports werden gelesen, Größe wird gezählt', () => {
    const a = leseLayoutDatei(JSON.stringify(layoutDatei))
    expect(a).toMatchObject({ ok: true, gruppen: 1, artikel: 1 })
    const b = leseLayoutDatei(JSON.stringify({ layout: layoutDatei, zusammenfassung: { gruppen: 1, artikel: 1, optionsgruppen: 0 }, hinweise: [] }))
    expect(b).toMatchObject({ ok: true, gruppen: 1, artikel: 1 })
  })

  it('Unsinn wird verständlich abgelehnt', () => {
    expect(leseLayoutDatei('kein json')).toEqual({ ok: false, fehler: 'Das ist keine JSON-Datei.' })
    const r = leseLayoutDatei(JSON.stringify({ irgendwas: 1 }))
    expect(r.ok).toBe(false)
    expect(!r.ok && r.fehler).toContain('keine Layout-Datei der Kassa')
    expect(leseLayoutDatei(JSON.stringify({ gruppen: [] })).ok).toBe(false)
  })
})

describe('Eingaben für Drucker und Kassen', () => {
  it('Drucker: leere Zeilen fallen weg, Port leer = 9100', () => {
    const r = pruefeDrucker([{ name: ' Küche ', ip: '192.168.1.50', port: '' }, { name: '', ip: '', port: '9100' }])
    expect(r).toEqual({ ok: true, drucker: [{ name: 'Küche', ip: '192.168.1.50', port: 9100 }] })
  })

  it('Drucker: Pflichtfelder, Port, doppelte Namen', () => {
    expect(pruefeDrucker([{ name: '', ip: '', port: '' }])).toMatchObject({ ok: false, fehler: 'Mindestens einen Drucker eintragen.' })
    expect(pruefeDrucker([{ name: 'Küche', ip: '', port: '9100' }])).toMatchObject({ ok: false, fehler: 'Jeder Drucker braucht Name und Adresse.' })
    expect(pruefeDrucker([{ name: 'Küche', ip: '1.2.3.4', port: '70000' }])).toMatchObject({ ok: false })
    expect(pruefeDrucker([{ name: 'Küche', ip: '1.2.3.4', port: 'abc' }])).toMatchObject({ ok: false })
    expect(pruefeDrucker([{ name: 'Küche', ip: '1.2.3.4', port: '9100' }, { name: 'küche', ip: '1.2.3.5', port: '9100' }])).toMatchObject({ ok: false, fehler: 'Zwei Drucker haben denselben Namen.' })
  })

  it('Kassen: nur geänderte, nicht leere Bezeichnungen werden zum Auftrag', () => {
    expect(geaenderteKassen(ziel, {})).toEqual([])
    expect(geaenderteKassen(ziel, { 'K-001': 'Schank', 'K-002': '  Terrasse ' })).toEqual([{ kassenId: 'K-002', bezeichnung: 'Terrasse' }])
    expect(geaenderteKassen(ziel, { 'K-001': '   ' })).toEqual([])
  })
})

describe('Netzscan — Eingabe und Ergebnis', () => {
  it('Bereiche: leer = automatisch; getrennt durch Komma, Leerzeichen oder Zeile; vereinheitlicht', () => {
    expect(pruefeBereiche('  ')).toEqual({ ok: true, bereiche: [] })
    expect(pruefeBereiche('192.168.1.17/24, 10.0.0.9\n192.168.1.0/24')).toEqual({ ok: true, bereiche: ['192.168.1.0/24', '10.0.0.9'] })
  })

  it('Bereiche: dieselben Grenzen wie auf der Box', () => {
    expect(pruefeBereiche('192.168.0.0/16')).toMatchObject({ ok: false, fehler: expect.stringContaining('zu groß') })
    expect(pruefeBereiche('8.8.8.0/24')).toMatchObject({ ok: false, fehler: expect.stringContaining('privaten') })
    expect(pruefeBereiche('10.0.0.0/24 10.0.1.0/24 10.0.2.0/24 10.0.3.0/24 10.0.4.0/24')).toMatchObject({ ok: false })
    expect(pruefeBereiche('drucker.local')).toMatchObject({ ok: false })
  })

  const drucker = { ip: '192.168.1.50', ports: [80, 9100], drucker: true, modell: 'EPSON TM-T88VI', name: 'Kueche' }
  const router = { ip: '192.168.1.1', ports: [80, 443], drucker: false, modell: null, name: null }

  it('Darstellung: Ports mit Bedeutung, Modell und Name', () => {
    expect([9100, 515, 631, 80, 443, 8080].map(portName)).toEqual(['9100 (RAW)', '515 (LPD)', '631 (IPP)', '80 (Web)', '443 (Web)', '8080'])
    expect(geraetBeschreibung(drucker)).toBe('EPSON TM-T88VI · Kueche')
    expect(geraetBeschreibung({ ...drucker, name: null })).toBe('EPSON TM-T88VI')
    expect(geraetBeschreibung(router)).toBe('—')
  })

  it('Übernehmen: nur Drucker, Port 9100, SNMP-Name als Vorschlag, höchstens 20', () => {
    expect(druckerZeilenAus([router, drucker, { ...drucker, ip: '192.168.1.51', name: null, ports: [631] }])).toEqual([
      { name: 'Kueche', ip: '192.168.1.50', port: '9100' },
      { name: '', ip: '192.168.1.51', port: '9100' },
    ])
    const viele = Array.from({ length: 25 }, (_, i) => ({ ...drucker, ip: `10.0.0.${i + 1}` }))
    expect(druckerZeilenAus(viele)).toHaveLength(20)
  })
})
