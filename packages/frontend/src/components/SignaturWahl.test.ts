/**
 * Signaturwahl bei der Einrichtung: ausdrücklich wählen, ausdrücklich bestätigen — und Test/Demo gibt es für die
 * Produktion nicht (der Startbeleg ist Teil der Kette und lässt sich nicht mehr neu signieren).
 */
import { describe, it, expect } from 'vitest'
import { LEERE_SIGNATUR, baueSignaturWahl, type SignaturEingabe } from './SignaturWahl'

const mit = (teil: Partial<SignaturEingabe>): SignaturEingabe => ({ ...LEERE_SIGNATUR, ...teil })

describe('baueSignaturWahl', () => {
  it('ohne Wahl: Fehler', () => {
    expect(baueSignaturWahl(LEERE_SIGNATUR)).toEqual({ fehler: 'Bitte wählen, womit die Kasse signiert.' })
  })

  it('gewählt, aber nicht bestätigt: Fehler — für jeden Weg', () => {
    for (const art of ['software', 'atrust_chip', 'atrust_hsm'] as const) {
      const r = baueSignaturWahl(mit({ art, kartePin: '1234', atrustBenutzer: 'u1', atrustPasswort: 'x' }))
      expect(r).toEqual({ fehler: 'Bitte bestätigen, dass der Signaturweg mit dem Kunden geklärt ist.' })
    }
  })

  it('Stick und A-Trust online, bestätigt: erlaubt, auch in der Produktion', () => {
    expect(baueSignaturWahl(mit({ art: 'atrust_chip', kartePin: '1234', bestaetigt: true }), 'produktion'))
      .toEqual({ wahl: { art: 'atrust_chip', kartePin: '1234' } })
    const online = baueSignaturWahl(mit({ art: 'atrust_hsm', atrustBenutzer: 'u1', atrustPasswort: 'x', bestaetigt: true }), 'produktion')
    expect('wahl' in online && online.wahl.art).toBe('atrust_hsm')
  })

  it('Test/Demo: nur in der Testumgebung', () => {
    expect(baueSignaturWahl(mit({ art: 'software', bestaetigt: true }), 'test')).toEqual({ wahl: { art: 'software' } })
    const r = baueSignaturWahl(mit({ art: 'software', bestaetigt: true }), 'produktion')
    expect('fehler' in r && r.fehler).toMatch(/nicht erlaubt/)
  })
})
