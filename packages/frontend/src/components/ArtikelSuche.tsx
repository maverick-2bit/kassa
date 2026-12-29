/** Suchfeld mit Trefferliste: Bezeichnung, Artikelnummer oder EAN; Enter nimmt den ersten Treffer */

import { useMemo, useState, type ReactNode } from 'react'
import type { Artikel } from '@kassa/shared'
import { Input } from './ui/Input'

export function ArtikelSuche({ artikel, onWahl, rechts, autoFocus }: {
  artikel: Artikel[]
  onWahl:  (a: Artikel) => void
  /** Rechts in der Trefferzeile, z. B. der Preis */
  rechts?: (a: Artikel) => ReactNode
  autoFocus?: boolean
}) {
  const [suche, setSuche] = useState('')
  const treffer = useMemo(() => {
    const worte = suche.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (worte.length === 0) return []
    return artikel.filter(a => {
      const text = `${a.bezeichnung} ${a.artikelnummer ?? ''} ${a.ean ?? ''} ${a.herstellerArtikelnummer ?? ''}`.toLowerCase()
      return worte.every(w => text.includes(w))
    }).slice(0, 12)
  }, [suche, artikel])
  const nimm = (a: Artikel) => { onWahl(a); setSuche('') }

  return (
    <div className="relative">
      <Input
        aria-label="Artikel suchen"
        placeholder="Artikel suchen: Bezeichnung, Artikelnummer oder EAN"
        value={suche}
        autoFocus={autoFocus}
        onChange={e => setSuche(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); if (treffer[0]) nimm(treffer[0]) }
          if (e.key === 'Escape' && suche) { e.stopPropagation(); setSuche('') }
        }}
        className="w-full"
      />
      {suche.trim() && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-md border border-line bg-panel shadow-lg">
          {treffer.length === 0 && <p className="px-3 py-2 text-sm text-ink-subtle">Kein Artikel gefunden</p>}
          {treffer.map(a => (
            <button key={a.id} type="button" onClick={() => nimm(a)}
                    className="flex w-full items-baseline justify-between gap-3 border-b border-line px-3 py-2 text-left text-sm last:border-0 hover:bg-panel-2">
              <span className="min-w-0 text-ink">
                {a.bezeichnung}
                <span className="ml-2 text-xs text-ink-subtle">{a.artikelnummer}{a.lagerstandAktiv ? ` · Lager ${a.lagerstandMenge ?? 0}` : ''}{a.seriennummernAktiv ? ' · Seriennummer' : ''}</span>
              </span>
              {rechts && <span className="shrink-0 font-mono text-ink-muted">{rechts(a)}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
