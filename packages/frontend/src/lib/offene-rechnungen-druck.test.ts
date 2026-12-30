import { describe, it, expect } from 'vitest'
import type { OffenerPostenResponse } from '@kassa/shared'
import { offeneRechnungenHtml } from './offene-rechnungen-druck'

const posten = (p: Partial<OffenerPostenResponse>): OffenerPostenResponse => ({
  id: 'x', nummer: 1, datum: '2027-01-10T10:00:00Z', status: 'offen', kundeId: null, betragCent: 12000, bezahltCent: 0, restCent: 12000,
  zahlungen: [], mahnungen: [], createdAt: '', updatedAt: '', ...p,
})

describe('Liste offener Rechnungen', () => {
  it('druckt nur Offenes, älteste zuerst, mit Summe und Überfälligem', () => {
    const html = offeneRechnungenHtml([
      posten({ sammelrechnungNummer: 202700002, faelligAm: '2027-02-10' }),
      posten({ sammelrechnungNummer: 202700001, datum: '2027-01-02T10:00:00Z', faelligAm: '2027-01-16', bezahltCent: 2000, restCent: 10000, kunde: { id: 'k', nummer: 1, bezeichnung: 'A <b> & Co', land: 'AT' } }),
      posten({ nummer: 9, status: 'bezahlt', bezahltCent: 12000, restCent: 0 }),
    ], 'Firma', '2027-01-20')
    expect(html).toContain('2 offen')
    expect(html).toContain('A &lt;b&gt; &amp; Co')
    expect(html).not.toContain('OP-0009')
    expect(html).toMatch(/Summe offen<\/td><td class="r">[^<]*220,00/)
    expect(html).toMatch(/davon überfällig \(1\)<\/td><td class="r spaet">[^<]*100,00/)
    expect(html.indexOf('02.01.2027')).toBeLessThan(html.indexOf('10.01.2027'))
  })
})
