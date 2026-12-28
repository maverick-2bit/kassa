import { describe, it, expect } from 'vitest'
import type { SammelrechnungResponse } from '@kassa/shared'
import { generiereSammelrechnungHtml } from './rechnung'

const mandant = { firmenname: 'Test e.U.', uid: 'ATU12345678', iban: 'AT611904300234573201', zahlungszielTage: 14 }
const ls = (nummer: number) => ({
  id: `l${nummer}`, nummer, datum: '2026-12-01T10:00:00.000Z', status: 'abgeschlossen' as const, createdAt: '2026-12-01T10:00:00.000Z',
  positionen: [{ bezeichnung: 'Service', menge: 1, einzelpreisBreutto: 12000, mwstSatz: 'normal' as const }],
})
const sr = (extra: Partial<SammelrechnungResponse> = {}): SammelrechnungResponse => ({
  id: 's1', nummer: 3, datum: '2026-12-01T10:00:00.000Z', createdAt: '2026-12-01T10:00:00.000Z',
  gesamtbetragCent: 12000, lieferscheine: [ls(1)], ...extra,
})

describe('Rechnung aus dem Angebotszweig (A4)', () => {
  it('heißt mit einem Lieferschein „Rechnung", mit mehreren „Sammelrechnung"', () => {
    expect(generiereSammelrechnungHtml(sr(), mandant)).toContain('<h1>Rechnung</h1>')
    expect(generiereSammelrechnungHtml(sr({ lieferscheine: [ls(1), ls(2)] }), mandant)).toContain('<h1>Sammelrechnung</h1>')
    expect(generiereSammelrechnungHtml(sr({ storniertAm: '2026-12-05T10:00:00.000Z', stornoNummer: 1 }), mandant, { storno: true }))
      .toContain('<h1>Stornorechnung</h1>')
  })

  it('das eingefrorene Zahlungsziel geht vor; ohne gilt die Vorgabe des Betriebs', () => {
    expect(generiereSammelrechnungHtml(sr(), mandant)).toContain('(14 Tage ab Rechnungsdatum)')
    expect(generiereSammelrechnungHtml(sr({ zahlungszielTage: 30 }), mandant)).toContain('(30 Tage ab Rechnungsdatum)')
    const sofort = generiereSammelrechnungHtml(sr({ zahlungszielTage: 0 }), mandant)
    expect(sofort).toContain('Zahlbar bis')
    expect(sofort).not.toContain('ab Rechnungsdatum')
  })

  it('druckt den Hinweis des Kunden, maskiert, auch auf der Stornorechnung', () => {
    const mit = sr({ rechnungshinweis: 'Steuerschuld <geht> über', storniertAm: '2026-12-05T10:00:00.000Z', stornoNummer: 1 })
    expect(generiereSammelrechnungHtml(mit, mandant)).toContain('Steuerschuld &lt;geht&gt; über')
    expect(generiereSammelrechnungHtml(mit, mandant, { storno: true })).toContain('Steuerschuld &lt;geht&gt; über')
    expect(generiereSammelrechnungHtml(sr(), mandant)).not.toContain('<div class="rechnungshinweis">')
  })
})
