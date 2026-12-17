/**
 * ArtikelGrid: Mengen-Badge und Restbestand. Was im Warenkorb liegt, zieht der angezeigte Bestand sofort ab (gebucht
 * wird erst beim Abschließen/Bonieren); am Tisch zeigt das Badge auch, was schon gebucht ist.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Artikel, Kategorie } from '@kassa/shared'
import { ArtikelGrid } from './ArtikelGrid'

const kategorie = { id: '10000000-0000-0000-0000-000000000001', name: 'Getränke', aktiv: true, reihenfolge: 0, parentId: null, farbe: null } as unknown as Kategorie
const bier = {
  id: '20000000-0000-0000-0000-000000000001', bezeichnung: 'Bier', kategorieId: kategorie.id, preisBruttoCent: 450,
  reihenfolge: 0, lagerstandAktiv: true, lagerstandMenge: 5, verfuegbareMenge: null, istBestandteil: false,
  istFavorit: false, favoritenReihenfolge: 0, aktiv: true,
} as unknown as Artikel

function zeige(props: { mengen?: Map<string, number>; vorgemerkt?: Map<string, number> }): string {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
  return renderToStaticMarkup(
    <ArtikelGrid
      artikel={[bier]} kategorien={[kategorie]} onArtikelClick={() => undefined} loading={false}
      startKategorieId={kategorie.id}
      {...(props.mengen ? { mengenProArtikel: props.mengen } : {})}
      {...(props.vorgemerkt ? { vorgemerkteMengen: props.vorgemerkt } : {})}
    />,
  )
}

describe('ArtikelGrid: Bestand und Mengen-Badge', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('ohne Warenkorb: voller Restbestand', () => {
    expect(zeige({})).toContain('noch 5')
  })

  it('Kasse: der Warenkorb zieht den Bestand sofort ab', () => {
    const h = zeige({ mengen: new Map([[bier.id, 2]]) })
    expect(h).toContain('noch 3')
  })

  it('Tisch: Badge zählt Gebuchtes mit, der Bestand zieht nur den Warenkorb ab', () => {
    const h = zeige({ mengen: new Map([[bier.id, 6]]), vorgemerkt: new Map([[bier.id, 1]]) })
    expect(h).toContain('>6<')
    expect(h).toContain('noch 4')
  })

  it('liegt der ganze Rest im Warenkorb, ist der Artikel ausverkauft', () => {
    const h = zeige({ mengen: new Map([[bier.id, 5]]) })
    expect(h).toContain('Ausverkauft')
    expect(h).not.toContain('noch ')
  })
})
