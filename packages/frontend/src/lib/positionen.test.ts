import { describe, it, expect } from 'vitest'
import type { Artikel } from '@kassa/shared'
import { leereZeile, leseZahl, positionZuZeile, serialPositionen, zeileZuPosition, type Zeile } from './positionen'

const zeile = (z: Partial<Zeile>): Zeile => ({ ...leereZeile(), bezeichnung: 'X', preis: '10', ...z })

describe('Positionszeilen', () => {
  it('liest Zahlen wie getippt und lehnt Unsinn ab', () => {
    expect(['1.234,50', '1234,5', '1234.5', ' 12 ', '-3,20', '€ 5'].map(leseZahl)).toEqual([1234.5, 1234.5, 1234.5, 12, -3.2, 5])
    expect(['', '12abc', '1,2,3', 'abc', '1.2.3'].map(leseZahl)).toEqual([null, null, null, null, null])
  })
  it('macht daraus Netto- oder Bruttopositionen und wieder zurück', () => {
    const netto = zeileZuPosition(zeile({ preis: '1.234,50', rabatt: '25', einheit: 'Std.', zusatz: ' A\nB ', menge: '1,5' }), true)
    expect(netto).toEqual({ bezeichnung: 'X', menge: 1.5, mwstSatz: 'normal', einzelpreisBreutto: 148140, einzelpreisNettoCent: 123450, rabattProzent: 25, einheit: 'Std.', zusatz: 'A\nB' })
    if (typeof netto === 'string') throw new Error(netto)
    expect(zeileZuPosition(positionZuZeile(netto), true)).toEqual(netto)
    expect(zeileZuPosition(zeile({}), false)).toEqual({ bezeichnung: 'X', menge: 1, mwstSatz: 'normal', einzelpreisBreutto: 1000 })
  })
  it('nennt den Grund, wenn etwas fehlt', () => {
    expect(zeileZuPosition(zeile({ bezeichnung: ' ' }), true)).toMatch(/Bezeichnung/)
    expect(zeileZuPosition(zeile({ menge: '0' }), true)).toMatch(/Menge/)
    expect(zeileZuPosition(zeile({ preis: '' }), true)).toMatch(/Preis/)
    expect(zeileZuPosition(zeile({ rabatt: '101' }), true)).toMatch(/Rabatt/)
  })
  it('findet Positionen mit Seriennummern, auch bei Teillieferung', () => {
    const artikel = [{ id: 'a', seriennummernAktiv: true }, { id: 'b', seriennummernAktiv: false }] as Artikel[]
    const pos = ['a', 'b', undefined, 'a'].map(id => ({ bezeichnung: 'P', menge: 2, einzelpreisBreutto: 1, mwstSatz: 'normal' as const, ...(id ? { artikelId: id } : {}) }))
    expect(serialPositionen(pos, artikel).map(p => p.positionIndex)).toEqual([0, 3])
    expect(serialPositionen(pos, artikel, [1, 2, 2, 0])).toMatchObject([{ positionIndex: 0, menge: 1 }])
  })
})
