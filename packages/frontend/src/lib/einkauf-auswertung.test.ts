import { describe, expect, it } from 'vitest'
import type { Lagerbuchung, Wareneingang } from '@kassa/shared'
import { aufstellung, aufstellungCsv, eingangStatus, lieferantenAuswertung, offeneEingangsrechnungen, offeneListe, summenJeArt } from './einkauf-auswertung'
import { drucklisteHtml } from './tabellendruck'

const HEUTE = '2027-02-15'
const eingang = (id: string, extra: Partial<Wareneingang> = {}): Wareneingang => ({
  id, nummer: `WE${id}`, lieferantId: 'l1', lieferantName: 'Groß & Handel', datum: '2027-02-01', rechnungsnummer: `R${id}`, rechnungsdatum: '2027-02-01',
  rechnungsbetragCent: 12000, faelligAm: '2027-02-28', bezahltAm: null, notiz: null, positionen: [], warenwertCent: 10000, benutzer: '',
  storniertAm: null, createdAt: '', ...extra,
})
const liste = [
  eingang('1'),
  eingang('2', { faelligAm: '2027-02-14' }),
  eingang('3', { bezahltAm: '2027-02-10' }),
  eingang('4', { storniertAm: '2027-02-02T00:00:00Z' }),
  eingang('5', { rechnungsnummer: null, rechnungsbetragCent: null, faelligAm: null }),
  eingang('6', { faelligAm: null, datum: '2026-12-20', lieferantId: 'l2', lieferantName: 'Alt', rechnungsbetragCent: null }),
]
const buchung = (art: Lagerbuchung['art'], menge: number, ek: number | null, extra: Partial<Lagerbuchung> = {}): Lagerbuchung => ({
  id: `${art}${menge}`, artikelId: null, bezeichnung: 'Kabel', art, datum: '2027-02-01', menge, bestandNachher: 0, einkaufspreisCent: ek,
  wertCent: ek === null ? null : menge * ek, mwstSatz: 'normal', grund: null, seriennummern: [], benutzer: '', storniertAm: null, createdAt: '', ...extra,
})

describe('Eingangsrechnungen', () => {
  it('Status: am Fälligkeitstag noch offen, danach überfällig', () => {
    expect(liste.map(w => eingangStatus(w, HEUTE))).toEqual(['offen', 'ueberfaellig', 'bezahlt', 'storniert', 'ohne-rechnung', 'offen'])
    expect(eingangStatus(liste[1]!, '2027-02-14')).toBe('offen')
  })
  it('offene: nächstes Zahlungsziel zuerst, ohne Ziel zuletzt; fehlender Betrag wird genannt', () => {
    expect(offeneEingangsrechnungen(liste, HEUTE).map(w => w.id)).toEqual(['2', '1', '6'])
    const d = offeneListe(liste, 'Firma', HEUTE)
    expect(d.summen).toEqual([['Summe offen', '240,00'], ['davon überfällig (1)', '120,00']])
    expect(d.hinweis).toContain('1 Rechnung ohne erfassten Betrag')
  })
  it('je Lieferant: Zeitraum für den Einkauf, offene Beträge mit Stand heute, ohne Stornos', () => {
    expect(lieferantenAuswertung(liste, '2027-01-01', '2027-12-31', HEUTE)).toEqual([
      { lieferantId: 'l1', name: 'Groß & Handel', anzahl: 4, warenwertCent: 40000, rechnungCent: 36000, offenCent: 24000, ueberfaelligCent: 12000 },
    ])
    expect(lieferantenAuswertung(liste, '', '', HEUTE).map(z => z.name)).toEqual(['Groß & Handel', 'Alt'])
  })
})

describe('Aufstellung der Lagerbuchungen', () => {
  const b = [buchung('bruch', -2, 500), buchung('schwund', -1, null), buchung('schwund', -3, 100, { grund: 'Fehlt', seriennummern: ['X1'] }), buchung('bruch', -9, 500, { storniertAm: 'x' })]
  it('summiert je Art ohne Stornos und nennt Buchungen ohne Einkaufspreis', () => {
    expect(summenJeArt(b)).toEqual([{ art: 'schwund', menge: -4, wertCent: -300, ohnePreis: 1 }, { art: 'bruch', menge: -2, wertCent: -1000, ohnePreis: 0 }])
    expect(aufstellung(b, 'F', 'Z').hinweis).toContain('1 Buchung ohne Einkaufspreis')
  })
  it('CSV mit Überschrift, nach Art gruppiert', () => {
    const csv = aufstellungCsv(b)
    expect(csv[0]).toEqual(['Datum', 'Art', 'Artikel', 'Menge', 'EK netto', 'USt-Satz', 'Grund', 'Wert netto'])
    expect(csv.slice(1).map(z => [z[1], z[3], z[6], z[7]])).toEqual([['Schwund', '-1', '', '–'], ['Schwund', '-3', 'Fehlt · SN X1', '-3,00'], ['Bruch', '-2', '', '-10,00']])
  })
  it('Druck maskiert Sonderzeichen', () => {
    const html = drucklisteHtml(offeneListe(liste, '<b>Firma', HEUTE))
    expect(html).toContain('Groß &amp; Handel')
    expect(html).toContain('&lt;b&gt;Firma')
    expect(html).not.toContain('<b>Firma')
  })
})
