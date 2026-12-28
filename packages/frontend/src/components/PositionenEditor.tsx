/**
 * Positionen für Angebot, Auftrag und Lieferschein erfassen: Artikel suchen oder frei eingeben, Menge, Einheit, Preis,
 * Rabatt, Zusatztext. Der Preis ist netto oder brutto, je nach Einstellung des Betriebs.
 */

import { useMemo, useState } from 'react'
import type { Artikel, MwStSatz } from '@kassa/shared'
import { belegsumme, berechneSteueraufteilungVonPositionen, einzelbetrag, formatMenge, MWST_LABELS, nettoAusBrutto } from '@kassa/shared'
import { formatPreis } from '../lib/format'
import { listenPreisFuer, type ListenPreise } from '../lib/preisliste'
import { leereZeile, zeileZuPosition, type Zeile } from '../lib/positionen'
import { Button } from './ui/Button'
import { Input } from './ui/Input'
import { Select } from './ui/Select'

const euro = (cent: number) => (cent / 100).toFixed(2).replace('.', ',')

export function PositionenEditor({ zeilen, onChange, netto, artikel, preise }: {
  zeilen:   Zeile[]
  onChange: (z: Zeile[]) => void
  netto:    boolean
  artikel:  Artikel[]
  /** Sonderpreise des Kunden (brutto) */
  preise:   ListenPreise | null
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

  const nimm = (a: Artikel) => {
    const brutto = listenPreisFuer(preise, a) ?? a.preisBruttoCent
    onChange([...zeilen, {
      ...leereZeile(), artikelId: a.id, bezeichnung: a.bezeichnung, mwstSatz: a.mwstSatz as MwStSatz,
      ...(a.artikelnummer ? { artikelnummer: a.artikelnummer } : {}),
      preis: euro(netto ? nettoAusBrutto(brutto, a.mwstSatz) : brutto),
    }])
    setSuche('')
  }
  const setze = (i: number, patch: Partial<Zeile>) => onChange(zeilen.map((z, k) => (k === i ? { ...z, ...patch } : z)))

  const gueltig = zeilen.flatMap(z => { const p = zeileZuPosition(z, netto); return typeof p === 'string' ? [] : [p] })
  const steuer  = berechneSteueraufteilungVonPositionen(gueltig)

  return (
    <div className="space-y-3">
      <div className="relative">
        <Input
          aria-label="Artikel suchen"
          placeholder="Artikel suchen: Bezeichnung, Artikelnummer oder EAN"
          value={suche}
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
                <span className="shrink-0 font-mono text-ink-muted">
                  {formatPreis(netto ? nettoAusBrutto(listenPreisFuer(preise, a) ?? a.preisBruttoCent, a.mwstSatz) : listenPreisFuer(preise, a) ?? a.preisBruttoCent)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {zeilen.map((z, i) => {
        const p = zeileZuPosition(z, netto)
        return (
          <div key={z.schluessel} data-testid="position" className="space-y-2 rounded-lg border border-line bg-panel-2 p-3">
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-12">
              <div className="col-span-6 sm:col-span-12">
                <Input aria-label={`Bezeichnung Position ${i + 1}`} placeholder="Bezeichnung" maxLength={200} value={z.bezeichnung}
                       onChange={e => setze(i, { bezeichnung: e.target.value })} className="w-full" />
              </div>
              <Feld label="Menge" breite="col-span-2">
                <Input aria-label={`Menge Position ${i + 1}`} inputMode="decimal" value={z.menge} onChange={e => setze(i, { menge: e.target.value })} className="w-full" />
              </Feld>
              <Feld label="Einheit" breite="col-span-2">
                <Input aria-label={`Einheit Position ${i + 1}`} placeholder="Stk." maxLength={20} list="einheiten" value={z.einheit}
                       onChange={e => setze(i, { einheit: e.target.value })} className="w-full" />
              </Feld>
              <Feld label={netto ? 'Preis netto €' : 'Preis brutto €'} breite="col-span-2 sm:col-span-3">
                <Input aria-label={`Preis Position ${i + 1}`} inputMode="decimal" value={z.preis} onChange={e => setze(i, { preis: e.target.value })} className="w-full" />
              </Feld>
              <Feld label="Rabatt %" breite="col-span-2">
                <Input aria-label={`Rabatt Position ${i + 1}`} inputMode="decimal" value={z.rabatt} onChange={e => setze(i, { rabatt: e.target.value })} className="w-full" />
              </Feld>
              <Feld label="MwSt" breite="col-span-4 sm:col-span-3">
                <Select aria-label={`MwSt Position ${i + 1}`} value={z.mwstSatz} onChange={e => setze(i, { mwstSatz: e.target.value as MwStSatz })} className="w-full">
                  {(Object.keys(MWST_LABELS) as MwStSatz[]).map(s => <option key={s} value={s}>{MWST_LABELS[s]}</option>)}
                </Select>
              </Feld>
            </div>
            <textarea aria-label={`Zusatztext Position ${i + 1}`} placeholder="Zusatztext (steht unter der Bezeichnung)" rows={z.zusatz.includes('\n') ? 3 : 1} maxLength={500}
                      value={z.zusatz} onChange={e => setze(i, { zusatz: e.target.value })}
                      className="w-full rounded-md border border-line-strong bg-panel px-3 py-1.5 text-sm" />
            <div className="flex items-center justify-between text-sm">
              <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => onChange(zeilen.filter((_, k) => k !== i))}>Entfernen</button>
              {typeof p === 'string'
                ? <span className="text-xs text-ink-muted">{p}</span>
                : <span className="font-mono font-semibold text-ink">{formatPreis(einzelbetrag(p))}{netto ? ' netto' : ''}</span>}
            </div>
          </div>
        )
      })}
      <datalist id="einheiten"><option value="Stk." /><option value="Std." /><option value="Pausch." /><option value="Monat" /><option value="m" /></datalist>

      <Button variant="secondary" size="sm" onClick={() => onChange([...zeilen, leereZeile()])}>+ Freie Position</Button>

      {gueltig.length > 0 && (
        <div className="ml-auto max-w-xs space-y-0.5 text-sm" data-testid="positionen-summe">
          {steuer.map(s => (
            <div key={s.satz} className="flex justify-between text-ink-muted">
              <span>Netto {formatPreis(s.nettoCent)} + {formatMenge(s.satz)} %</span><span className="font-mono">{formatPreis(s.ustCent)}</span>
            </div>
          ))}
          <div className="flex justify-between border-t border-line pt-1 font-bold text-ink">
            <span>Summe brutto</span><span className="font-mono">{formatPreis(belegsumme(gueltig))}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function Feld({ label, breite, children }: { label: string; breite: string; children: React.ReactNode }) {
  return <label className={`block ${breite}`}><span className="text-xs text-ink-muted">{label}</span>{children}</label>
}
