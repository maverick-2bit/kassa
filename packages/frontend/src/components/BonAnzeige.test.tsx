/**
 * BonAnzeige: digitaler Beleg. Unter einer Domain (Kassa im Internet) bekommt der Gast den Link zu seinem Beleg als
 * QR-Code; im LAN käme sein Handy dort nicht hin, er fotografiert wie bisher ab.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { BelegResponse } from '@kassa/shared'
import { BonAnzeige } from './BonAnzeige'

const beleg = {
  id: '30000000-0000-0000-0000-000000000001', belegTyp: 'Barzahlungsbeleg', belegDatum: '2026-12-11T10:00:00.000Z', belegNummer: 7,
  positionen: [], betraege: { normal: 0, ermaessigt1: 350, ermaessigt2: 0, ermaessigt3: 0, null: 0, besonders: 0 },
  gesamtbetragCent: 350, summeBarCent: 350, summeKarteCent: 0, summeSonstigeCent: 0, maschinenlesbareCode: '_R1-AT0_TEST',
} as unknown as BelegResponse

function zeige(protocol: string, hostname: string, belegModus = 'digital'): string {
  vi.stubGlobal('window', { location: { protocol, hostname } })
  vi.stubGlobal('localStorage', { getItem: () => null })
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}><BonAnzeige beleg={beleg} belegModus={belegModus} /></QueryClientProvider>,
  )
}

describe('BonAnzeige: digitaler Beleg', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('Kassa im Internet: QR-Code zum Mitnehmen, Abfotografieren auf Knopfdruck', () => {
    const h = zeige('https:', 'kasse.berta.example.at')
    expect(h).toContain('Beleg mitnehmen')
    expect(h).toContain('Abfotografieren statt scannen')
    // Der Link-Code braucht keinen Prüfcode-Hinweis
    expect(h).not.toContain('RKSV-Prüfcode')
  })

  it('im LAN unverändert: abfotografieren, kein Link', () => {
    for (const [p, host] of [['http:', '192.168.1.50'], ['http:', 'kasse.fritz.box'], ['https:', '192.168.1.50']] as const) {
      const h = zeige(p, host)
      expect(h).toContain('bitte abfotografieren')
      expect(h).toContain('RKSV-Prüfcode')
      expect(h).not.toContain('mitnehmen')
    }
  })

  it('im Druck-Modus kein digitaler Beleg', () => {
    expect(zeige('https:', 'kasse.berta.example.at', 'drucken')).not.toContain('Beleg mitnehmen')
  })
})
