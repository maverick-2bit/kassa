/**
 * Vor der Meldung an FinanzOnline: Eine Echtkasse mit Test/Demo-Signatur (AT0) oder mit einem AT0-Startbeleg lässt sich
 * nicht fiskalisieren. Der Server lehnt das ab, BEVOR er FinanzOnline anspricht.
 */

import { describe, it, expect } from 'vitest'
import { fiskalisierungsProblem } from '../src/services/beleg.service.js'

const AT0_CODE  = '_R1-AT0_KASSE-1_1_2026-11-01T10:00:00_0,00_0,00_0,00_0,00_0,00_abc_1234_def'
const AT1_CODE  = '_R1-AT1_KASSE-1_1_2026-11-01T10:00:00_0,00_0,00_0,00_0,00_0,00_abc_1234_def'

describe('fiskalisierungsProblem', () => {
  it('Produktion mit Software-Signatur: Problem, neue Kasse nötig', () => {
    expect(fiskalisierungsProblem({ seeTyp: 'software', umgebung: 'produktion', startbelegCode: AT0_CODE }))
      .toMatch(/NEUE Kasse/)
  })

  it('Test mit Software-Signatur: kein Problem hier (den Test/Demo-Betrieb lehnt der FinanzOnline-Client selbst ab)', () => {
    expect(fiskalisierungsProblem({ seeTyp: 'software', umgebung: 'test', startbelegCode: AT0_CODE })).toBeNull()
  })

  it('A-Trust-Kasse mit AT0-Startbeleg (nachträglich umgestellt): Problem, in jeder Umgebung', () => {
    for (const umgebung of ['test', 'produktion']) {
      for (const seeTyp of ['atrust_chip', 'atrust_hsm']) {
        expect(fiskalisierungsProblem({ seeTyp, umgebung, startbelegCode: AT0_CODE })).toMatch(/Startbeleg.*AT0/)
      }
    }
  })

  it('A-Trust-Kasse mit A-Trust-Startbeleg: kein Problem', () => {
    expect(fiskalisierungsProblem({ seeTyp: 'atrust_chip', umgebung: 'produktion', startbelegCode: AT1_CODE })).toBeNull()
    expect(fiskalisierungsProblem({ seeTyp: 'atrust_hsm', umgebung: 'produktion', startbelegCode: AT1_CODE })).toBeNull()
  })

  it('A-Trust-Kasse ohne gefundenen Startbeleg: kein Problem (nichts zu prüfen)', () => {
    expect(fiskalisierungsProblem({ seeTyp: 'atrust_chip', umgebung: 'produktion', startbelegCode: null })).toBeNull()
  })
})
