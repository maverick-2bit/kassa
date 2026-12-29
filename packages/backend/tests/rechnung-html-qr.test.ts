import { describe, expect, it } from 'vitest'
import jsQR from 'jsqr'
import QRCode from 'qrcode'
import { generiereRechnungHtml, type BelegResponse } from '@kassa/shared'

const CODE = '_R1-AT1_2bit-1_1_2026-12-29T21:41:47_0,00_0,00_0,00_0,00_0,00_XJikN6CzKrw=_2010BD93_+pbxRPA1Arw=_'
  + 's14lP7e8kmfgODTJtY1EbRd4x+Oza1TMPZKAS/Pvy9C7RLid9k6lJAyMKbN536P5TQ2d8wdoeLyVP5+P2gLRxw=='

const beleg = {
  id: '30000000-0000-0000-0000-000000000001', belegTyp: 'Startbeleg', belegDatum: '2026-12-29T20:41:47.000Z', belegNummer: 1,
  positionen: [], betraege: { normal: 0, ermaessigt1: 0, ermaessigt2: 0, ermaessigt3: 0, null: 0, besonders: 0 },
  gesamtbetragCent: 0, summeBarCent: 0, summeKarteCent: 0, summeSonstigeCent: 0, zertifikatSn: '2010BD93', maschinenlesbareCode: CODE,
} as unknown as BelegResponse

/** Den gezeichneten SVG-Pfad in ein Bild umsetzen und wie ein Scanner lesen */
function lies(html: string): string | undefined {
  const svg = /<div class="rksv-qr"><svg [^>]*viewBox="0 0 (\d+) \d+"[^>]*><path d="([^"]+)"/.exec(html)
  if (!svg) return undefined
  const [groesse, rand, punkt] = [Number(svg[1]), 4, 4]
  const breite = (groesse + 2 * rand) * punkt
  const bild   = new Uint8ClampedArray(breite * breite * 4).fill(255)
  for (const [, x, y] of svg[2]!.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let dy = 0; dy < punkt; dy++) for (let dx = 0; dx < punkt; dx++) {
      const i = (((Number(y) + rand) * punkt + dy) * breite + (Number(x) + rand) * punkt + dx) * 4
      bild[i] = bild[i + 1] = bild[i + 2] = 0
    }
  }
  const lesen = (jsQR as unknown as { default?: typeof jsQR }).default ?? jsQR
  return lesen(bild, breite, breite)?.data
}

describe('A4-Beleg', () => {
  const html = generiereRechnungHtml(beleg, { firmenname: 'Test e.U.', uid: 'ATU12345678' },
    code => QRCode.create(code, { errorCorrectionLevel: 'M' }).modules)

  it('trägt den RKSV-Code als lesbaren QR-Code', () => { expect(lies(html)).toBe(CODE) })

  it('enthält keinen eigenen Druckbefehl (die CSP blockiert ihn; gedruckt wird vom öffnenden Fenster)', () => {
    expect(html).not.toMatch(/<script|onload=/)
  })
})
