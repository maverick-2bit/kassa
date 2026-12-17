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

  it('Foto-Beleg zeigt den Rechnungskopf (Firma, Anschrift aus dem Kopftext, UID), der Link-Code nicht', () => {
    const auth = { mandant: { firmenname: 'Gasthof Berta', uid: 'ATU12345678' }, user: {}, kassen: [] }
    const anzeigen = (hostname: string) => {
      vi.stubGlobal('window', { location: { protocol: 'https:', hostname } })
      vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'kassa:token' ? 't' : k === 'kassa:auth' ? JSON.stringify(auth) : null) })
      const qc = new QueryClient()
      qc.setQueryData(['mandant-stammdaten'], { belegKopftext: 'Hauptplatz 1\n8750 Judenburg' })
      return renderToStaticMarkup(
        <QueryClientProvider client={qc}><BonAnzeige beleg={beleg} belegModus="digital" /></QueryClientProvider>,
      )
    }
    const lan = anzeigen('192.168.1.50')            // im LAN: Foto-Beleg
    expect(lan).toContain('data-testid="foto-beleg-kopf"')
    expect(lan).toContain('Gasthof Berta')
    expect(lan).toContain('Hauptplatz 1')
    expect(lan).toContain('UID: ATU12345678')
    const internet = anzeigen('kasse.berta.example.at')  // Link zum Mitnehmen: kein großer Kopf
    expect(internet).not.toContain('foto-beleg-kopf')
  })
})
