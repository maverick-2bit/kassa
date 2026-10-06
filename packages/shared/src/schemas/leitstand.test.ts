/**
 * Vertrag `schema: 1` der Leitstand-Meldung (Box → Leitstand).
 *
 * Das Schema ist eine Allowlist (`.strict()`): was nicht ausdrücklich im Vertrag steht,
 * kann die Box nicht verlassen. Hier wird geprüft, dass das Beispiel des Vertrags gültig
 * ist, dass nur die drei Pflichtfelder gebraucht werden und dass jede Abweichung
 * (Zusatzfeld, zu lange Liste/Text, falscher Wert) abgelehnt wird.
 */

import { describe, it, expect } from 'vitest'
import {
  LEITSTAND_MAX_EINTRAEGE,
  LEITSTAND_MAX_TEXT,
  LeitstandAntwortSchema,
  LeitstandPayloadSchema,
  LeitstandStatusSchema,
  LeitstandTestErgebnisSchema,
} from './leitstand.js'

/** Das Beispiel aus dem Vertrag (alle optionalen Felder gesetzt) */
const VERTRAGSBEISPIEL = {
  schema: 1,
  gesendetAm: '2026-10-06T12:00:00.000Z',
  box: { hostname: 'KASSA-PC', os: 'windows', version: '0.8.54', laufzeitSekunden: 12345 },
  kassen: [
    {
      kassenId: 'KASSE-01', bezeichnung: 'Bar', firmenname: 'Gasthof Mayr',
      letzterBelegAm: '2026-10-06T11:58:12.000Z',
      signatur: { seeOk: true, finanzOnlineRegistriert: true },
    },
  ],
  db: { ok: true, latenzMs: 4 },
  sicherungen: { dbAlterStunden: 3.1, depAlterStunden: 3.1, offsiteAktiv: true, offsiteAlterStunden: 5.0 },
  drucker: [{ name: 'Bar-Bondrucker', ok: true, zuletztOkAm: '2026-10-06T11:59:00.000Z' }],
  zahlterminal: { konfiguriert: true, erreichbar: true },
  update: { verfuegbareVersion: '0.8.55', updaterLaeuft: true },
  fernwartung: { anbieter: 'teamviewer', id: '123456789' },
  speicher: { ramFreiMb: 1200, plattenFreiProzent: 55 },
  fehler: [
    { code: 'drucker.offline', schwere: 'warnung', text: 'Bar-Bondrucker nicht erreichbar', seit: '2026-10-06T11:40:00.000Z' },
  ],
}

const MINIMAL = { schema: 1, gesendetAm: '2026-10-06T12:00:00.000Z', box: { version: '0.8.54' } }

const klon = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

describe('LeitstandPayloadSchema — Vertrag schema 1', () => {
  it('nimmt das Beispiel des Vertrags an', () => {
    expect(LeitstandPayloadSchema.safeParse(VERTRAGSBEISPIEL).success).toBe(true)
  })

  it('braucht nur schema, gesendetAm und box.version', () => {
    expect(LeitstandPayloadSchema.safeParse(MINIMAL).success).toBe(true)
  })

  it.each([
    ['schema fehlt', (p: Record<string, unknown>) => { delete p.schema }],
    ['schema ist 2', (p: Record<string, unknown>) => { p.schema = 2 }],
    ['gesendetAm fehlt', (p: Record<string, unknown>) => { delete p.gesendetAm }],
    ['gesendetAm kein Zeitpunkt', (p: Record<string, unknown>) => { p.gesendetAm = 'gestern' }],
    ['box fehlt', (p: Record<string, unknown>) => { delete p.box }],
    ['box.version fehlt', (p: Record<string, unknown>) => { p.box = {} }],
  ])('lehnt ab: %s', (_name, aendere) => {
    const p = klon(MINIMAL) as Record<string, unknown>
    aendere(p)
    expect(LeitstandPayloadSchema.safeParse(p).success).toBe(false)
  })

  describe('Allowlist (.strict): Zusatzfelder werden abgelehnt', () => {
    it('auf oberster Ebene', () => {
      expect(LeitstandPayloadSchema.safeParse({ ...MINIMAL, umsatzCent: 1234 }).success).toBe(false)
    })

    it.each([
      ['box', (p: any) => { p.box.ip = '192.168.1.10' }],
      ['kassen[]', (p: any) => { p.kassen[0].umsatzHeute = 99 }],
      ['kassen[].signatur', (p: any) => { p.kassen[0].signatur.zertifikat = 'abc' }],
      ['db', (p: any) => { p.db.passwort = 'x' }],
      ['sicherungen', (p: any) => { p.sicherungen.pfad = '/data' }],
      ['drucker[]', (p: any) => { p.drucker[0].ip = '192.168.1.50' }],
      ['zahlterminal', (p: any) => { p.zahlterminal.ip = '192.168.1.60' }],
      ['update', (p: any) => { p.update.token = 'x' }],
      ['fernwartung', (p: any) => { p.fernwartung.kennwort = 'x' }],
      ['speicher', (p: any) => { p.speicher.pfad = '/' }],
      ['fehler[]', (p: any) => { p.fehler[0].detail = 'x' }],
    ])('in %s', (_ort, aendere) => {
      const p = klon(VERTRAGSBEISPIEL)
      aendere(p)
      expect(LeitstandPayloadSchema.safeParse(p).success).toBe(false)
    })
  })

  describe('Grenzen', () => {
    const viele = (n: number, eintrag: unknown) => Array.from({ length: n }, () => eintrag)

    it(`Arrays: höchstens ${LEITSTAND_MAX_EINTRAEGE} Einträge`, () => {
      const kasse = { kassenId: 'K' }
      const drucker = { name: 'D', ok: true }
      const fehler = { code: 'db.nicht-erreichbar', schwere: 'fehler', text: 'x' }
      for (const [feld, eintrag] of [['kassen', kasse], ['drucker', drucker], ['fehler', fehler]] as const) {
        expect(LeitstandPayloadSchema.safeParse({ ...MINIMAL, [feld]: viele(LEITSTAND_MAX_EINTRAEGE, eintrag) }).success).toBe(true)
        expect(LeitstandPayloadSchema.safeParse({ ...MINIMAL, [feld]: viele(LEITSTAND_MAX_EINTRAEGE + 1, eintrag) }).success).toBe(false)
      }
    })

    it(`Texte: höchstens ${LEITSTAND_MAX_TEXT} Zeichen, nie leer`, () => {
      const mitName = (name: string) => ({ ...MINIMAL, drucker: [{ name, ok: true }] })
      expect(LeitstandPayloadSchema.safeParse(mitName('x'.repeat(LEITSTAND_MAX_TEXT))).success).toBe(true)
      expect(LeitstandPayloadSchema.safeParse(mitName('x'.repeat(LEITSTAND_MAX_TEXT + 1))).success).toBe(false)
      expect(LeitstandPayloadSchema.safeParse(mitName('')).success).toBe(false)
    })

    it('fehler[].schwere: nur info, warnung, fehler', () => {
      const mit = (schwere: string) => ({ ...MINIMAL, fehler: [{ code: 'db.nicht-erreichbar', schwere, text: 'x' }] })
      for (const ok of ['info', 'warnung', 'fehler']) expect(LeitstandPayloadSchema.safeParse(mit(ok)).success).toBe(true)
      for (const falsch of ['kritisch', 'warning', 'FEHLER', '']) expect(LeitstandPayloadSchema.safeParse(mit(falsch)).success).toBe(false)
    })

    it('fehler[].code: stabiler Schlüssel aus Kleinbuchstaben, Ziffern, Punkt und Bindestrich', () => {
      const mit = (code: string) => ({ ...MINIMAL, fehler: [{ code, schwere: 'info', text: 'x' }] })
      for (const ok of ['drucker.offline', 'zahlterminal.nicht-erreichbar', 'db.nicht-erreichbar', 'sicherung.veraltet']) {
        expect(LeitstandPayloadSchema.safeParse(mit(ok)).success, ok).toBe(true)
      }
      for (const falsch of ['Drucker.offline', 'drucker offline', 'drucker', '', 'drucker.', 'x'.repeat(61) + '.y']) {
        expect(LeitstandPayloadSchema.safeParse(mit(falsch)).success, falsch).toBe(false)
      }
    })

    it('box.os: windows, linux oder andere', () => {
      for (const ok of ['windows', 'linux', 'andere']) expect(LeitstandPayloadSchema.safeParse({ ...MINIMAL, box: { version: '1', os: ok } }).success).toBe(true)
      expect(LeitstandPayloadSchema.safeParse({ ...MINIMAL, box: { version: '1', os: 'macos' } }).success).toBe(false)
    })

    it('Zahlen: Alter nicht negativ, Prozent 0–100, Latenz ganzzahlig', () => {
      const mit = (zusatz: Record<string, unknown>) => ({ ...MINIMAL, ...zusatz })
      expect(LeitstandPayloadSchema.safeParse(mit({ sicherungen: { dbAlterStunden: -1 } })).success).toBe(false)
      expect(LeitstandPayloadSchema.safeParse(mit({ speicher: { plattenFreiProzent: 101 } })).success).toBe(false)
      expect(LeitstandPayloadSchema.safeParse(mit({ speicher: { plattenFreiProzent: -1 } })).success).toBe(false)
      expect(LeitstandPayloadSchema.safeParse(mit({ db: { ok: true, latenzMs: 1.5 } })).success).toBe(false)
      expect(LeitstandPayloadSchema.safeParse(mit({ speicher: { ramFreiMb: 0, plattenFreiProzent: 0 } })).success).toBe(true)
    })

    it('fernwartung.id: nur Ziffern', () => {
      const mit = (id: string) => ({ ...MINIMAL, fernwartung: { anbieter: 'teamviewer', id } })
      expect(LeitstandPayloadSchema.safeParse(mit('123456789')).success).toBe(true)
      expect(LeitstandPayloadSchema.safeParse(mit('123 456 789')).success).toBe(false)
      expect(LeitstandPayloadSchema.safeParse(mit('abcdef123')).success).toBe(false)
    })
  })

  describe('nullbare Felder', () => {
    it('letzterBelegAm und zuletztOkAm dürfen null sein (noch keiner / nie ok gesehen)', () => {
      const p = {
        ...MINIMAL,
        kassen: [{ kassenId: 'K1', letzterBelegAm: null }],
        drucker: [{ name: 'D', ok: false, zuletztOkAm: null }],
        fehler: [{ code: 'drucker.offline', schwere: 'warnung', text: 'x', seit: null }],
      }
      expect(LeitstandPayloadSchema.safeParse(p).success).toBe(true)
    })
  })
})

describe('LeitstandAntwortSchema', () => {
  it('nimmt die Antwort des Vertrags an', () => {
    const r = LeitstandAntwortSchema.safeParse({ ok: true, intervallSekunden: 60, serverZeit: '2026-10-06T12:00:00.000Z', hinweise: ['Update verfügbar'] })
    expect(r.success).toBe(true)
  })

  it('ist tolerant gegenüber neuen Feldern und fehlenden Angaben, verlangt aber ok', () => {
    expect(LeitstandAntwortSchema.safeParse({ ok: true, neu: 1 }).success).toBe(true)
    expect(LeitstandAntwortSchema.safeParse({}).success).toBe(false)
    expect(LeitstandAntwortSchema.safeParse({ ok: 'ja' }).success).toBe(false)
    expect(LeitstandAntwortSchema.safeParse('<html>Anmeldung nötig</html>').success).toBe(false)
  })
})

describe('Verwaltung (Status + Testergebnis)', () => {
  it('Status: alle Felder nullbar bis auf aktiv', () => {
    const r = LeitstandStatusSchema.safeParse({
      aktiv: false, urlHost: null, intervallSekunden: null,
      letzteErfolgreicheMeldungAm: null, letzterFehler: null, naechsterVersuchAm: null,
    })
    expect(r.success).toBe(true)
  })

  it('Testergebnis: Status darf null sein (keine Antwort), Dauer nicht negativ', () => {
    expect(LeitstandTestErgebnisSchema.safeParse({ ok: false, status: null, dauerMs: 10_000, hinweise: [], fehler: 'Zeitüberschreitung' }).success).toBe(true)
    expect(LeitstandTestErgebnisSchema.safeParse({ ok: true, status: 200, dauerMs: -1, hinweise: [], fehler: null }).success).toBe(false)
  })
})
