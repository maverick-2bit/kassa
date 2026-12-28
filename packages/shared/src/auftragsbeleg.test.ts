import { describe, it, expect } from 'vitest'
import {
  belegsumme, bruttoAusNetto, einzelbetrag, formatBelegnummer, formatMenge, istNettobeleg, jahresnummernBereich, mitPreisbasis, nettoAusBrutto, runde,
} from './auftragsbeleg.js'
import { berechneSteueraufteilungVonPositionen } from './rechnung-html.js'
import type { AngebotPosition } from './schemas/angebot.js'

const pos = (p: Partial<AngebotPosition>): AngebotPosition =>
  ({ bezeichnung: 'X', menge: 1, einzelpreisBreutto: 0, mwstSatz: 'normal', ...p })

describe('Auftragsbelege rechnen', () => {
  it('rundet kaufmännisch und für negative Beträge spiegelbildlich', () => {
    expect(runde(2.5)).toBe(3)
    expect(runde(-2.5)).toBe(-3)
    expect(runde(1.005 * 1000)).toBe(1005)
    expect(Object.is(runde(-0.2), 0)).toBe(true)
  })

  it('Nettopositionen: erst je Satz summieren, dann versteuern', () => {
    // 3 × 0,33 netto: einzeln versteuert wären es 1,20; richtig sind 0,99 + 0,20 = 1,19
    const p = [1, 2, 3].map(() => mitPreisbasis(pos({ einzelpreisNettoCent: 33 }), true))
    expect(belegsumme(p)).toBe(119)
    expect(berechneSteueraufteilungVonPositionen(p)).toMatchObject([{ nettoCent: 99, ustCent: 20, bruttoCent: 119 }])
  })

  it('Rabatt wirkt auf die Zeile, Bruttopositionen bleiben wie bisher', () => {
    expect(einzelbetrag(pos({ einzelpreisNettoCent: 9900, menge: 2, rabattProzent: 25 }))).toBe(14850)
    expect(einzelbetrag(pos({ einzelpreisBreutto: 1999, menge: 3 }))).toBe(5997)
    expect(berechneSteueraufteilungVonPositionen([pos({ einzelpreisBreutto: 12000 })])).toMatchObject([{ nettoCent: 10000, ustCent: 2000 }])
  })

  it('Summe und Steueraufteilung stimmen immer überein, auch gemischt und negativ', () => {
    const saetze = ['normal', 'ermaessigt1', 'null'] as const
    for (let i = 0; i < 300; i++) {
      const p = Array.from({ length: 1 + i % 5 }, (_, k) => pos({
        menge: (1 + (i * 7 + k) % 30) / 4, mwstSatz: saetze[(i + k) % 3]!, rabattProzent: (i * k) % 40,
        einzelpreisBreutto: i * 37 + k, ...((i + k) % 2 ? { einzelpreisNettoCent: i * 31 + k } : {}),
      }))
      const negativ = p.map(x => ({ ...x, einzelpreisBreutto: -x.einzelpreisBreutto,
        ...(x.einzelpreisNettoCent !== undefined && { einzelpreisNettoCent: -x.einzelpreisNettoCent }) }))
      const summe = (z: { bruttoCent: number }[]) => z.reduce((s, x) => s + x.bruttoCent, 0)
      expect(summe(berechneSteueraufteilungVonPositionen(p))).toBe(belegsumme(p))
      expect(belegsumme(negativ) + belegsumme(p)).toBe(0)
    }
  })

  it('Netto → Brutto → Netto liefert denselben Nettopreis', () => {
    for (const satz of ['normal', 'ermaessigt1', 'ermaessigt2', 'ermaessigt3', 'besonders', 'null'])
      for (let n = 0; n < 5000; n++) expect(nettoAusBrutto(bruttoAusNetto(n, satz), satz)).toBe(n)
  })

  it('bringt Positionen auf die Preisbasis des Betriebs', () => {
    const netto = mitPreisbasis(pos({ einzelpreisBreutto: 12000 }), true)
    expect(netto).toMatchObject({ einzelpreisNettoCent: 10000, einzelpreisBreutto: 12000 })
    expect(istNettobeleg([netto])).toBe(true)
    expect(mitPreisbasis(netto, false)).not.toHaveProperty('einzelpreisNettoCent')
    expect(istNettobeleg([netto, pos({})])).toBe(false)
  })
})

describe('Belegnummern', () => {
  it('laufend und je Jahr', () => {
    expect(formatBelegnummer('rechnung', 7)).toBe('SR-0007')
    expect(formatBelegnummer('angebot', 12345)).toBe('A-12345')
    expect(formatBelegnummer('rechnung', jahresnummernBereich(2027).von + 1)).toBe('R2027001')
    expect(formatBelegnummer('lieferschein', 202701234)).toBe('L20271234')
    expect(formatBelegnummer('auftrag', 202700187)).toBe('AB2027187')
  })
  it('Mengen mit Komma', () => {
    expect(formatMenge(2)).toBe('2')
    expect(formatMenge(0.1 + 0.2)).toBe('0,3')
  })
})
