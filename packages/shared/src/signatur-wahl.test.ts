/**
 * Signaturwahl bei der Einrichtung: Test/Demo (Software, AT0) gibt es nur in der Testumgebung. Der Startbeleg ist Teil der
 * Kette und lässt sich nicht nachträglich neu signieren — eine Echtkasse mit AT0-Startbeleg ließe sich nie fiskalisieren.
 */

import { describe, it, expect } from 'vitest'
import { loeseSignaturAuf, SetupInputSchema, type SignaturWahl } from './schemas/setup.js'

const chip: SignaturWahl = { art: 'atrust_chip', kartePin: '1234' }
const online: SignaturWahl = { art: 'atrust_hsm', atrustBasisUrl: 'https://hs.a-trust.at/RegistrierkasseMobile/v2', atrustBenutzer: 'u1', atrustPasswort: 'x' }

describe('loeseSignaturAuf', () => {
  it('Test: ohne Angabe gilt Software (Skripte, Tests)', () => {
    expect(loeseSignaturAuf(undefined, 'test')).toEqual({ wahl: { art: 'software' } })
  })

  it('Test: Software, Stick und A-Trust online sind erlaubt', () => {
    for (const w of [{ art: 'software' } as const, chip, online]) {
      expect(loeseSignaturAuf(w, 'test')).toEqual({ wahl: w })
    }
  })

  it('Produktion: ohne Angabe ist ein Fehler — es gibt keinen stillen Vorschlag Software', () => {
    const r = loeseSignaturAuf(undefined, 'produktion')
    expect('fehler' in r && r.fehler).toMatch(/Signaturkarte im Stick oder A-Trust online/)
  })

  it('Produktion: Test/Demo ist ein Fehler', () => {
    const r = loeseSignaturAuf({ art: 'software' }, 'produktion')
    expect('fehler' in r && r.fehler).toMatch(/nicht erlaubt/)
  })

  it('Produktion: Stick und A-Trust online sind erlaubt', () => {
    expect(loeseSignaturAuf(chip, 'produktion')).toEqual({ wahl: chip })
    expect(loeseSignaturAuf(online, 'produktion')).toEqual({ wahl: online })
  })
})

describe('SetupInputSchema', () => {
  const eingabe = {
    firmenname: 'Test GmbH', uid: 'ATU12345678', kassenId: 'K-1',
    admin: { name: 'A', email: 'a@b.at', passwort: 'geheim1234' },
  }

  it('setzt die Signatur nicht mehr heimlich auf Software', () => {
    const r = SetupInputSchema.parse({ ...eingabe, umgebung: 'produktion' })
    expect(r.signatur).toBeUndefined()
  })
})
