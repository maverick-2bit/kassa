/**
 * SerialAuswahlModal — für jede serialisierte Position genau `menge` Seriennummern
 * aus dem freien Pool des Artikels wählen. Wird beim Lieferschein-Erstellen und
 * beim Kassieren (Rechnung/Bon) verwendet. Mit `erfassen` lassen sich Nummern auch eintippen oder scannen, die noch
 * nicht im Lager erfasst sind — der Lieferschein legt sie dann gleich an. Ist eine Nummer unbekannt, geht der Rest
 * ausdrücklich ohne Seriennummer hinaus.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { SerialZuweisung } from '@kassa/shared'
import { seriennummerApi } from '../lib/api'
import { Button } from './ui/Button'
import { Modal } from './ui/Modal'

export interface SerialPos {
  positionIndex: number
  bezeichnung:   string
  menge:         number
  artikelId:     string
  /** Schon zugewiesene Nummern (Lieferschein ändern) */
  vorgabe?:      string[]
}

export function SerialAuswahlModal({
  positionen,
  open,
  loading,
  onConfirm,
  onClose,
  title = 'Seriennummern wählen',
  confirmLabel = 'Übernehmen',
  erfassen = false,
  fehler,
}: {
  positionen:    SerialPos[]
  open:          boolean
  loading:       boolean
  onConfirm:     (zuweisungen: SerialZuweisung[]) => void
  onClose:       () => void
  title?:        string
  confirmLabel?: string
  erfassen?:     boolean
  fehler?:       string
}) {
  const [auswahl, setAuswahl] = useState<Record<number, string[]>>(() =>
    Object.fromEntries(positionen.flatMap(p => (p.vorgabe ? [[p.positionIndex, p.vorgabe]] : []))))

  const setPos = (idx: number, serials: string[]) => setAuswahl(prev => ({ ...prev, [idx]: serials }))

  // Beim Ändern: Was schon ohne Nummer geliefert wurde, bleibt es, bis jemand eine nachträgt
  const [ohne, setOhne] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(positionen.map(p => [p.positionIndex, !!p.vorgabe && p.vorgabe.length < Math.round(p.menge)])))
  const fehlt = (p: SerialPos) => Math.round(p.menge) - (auswahl[p.positionIndex]?.length ?? 0)

  const alleVollstaendig = positionen.every(p => fehlt(p) === 0 || (fehlt(p) > 0 && ohne[p.positionIndex]))

  const handleConfirm = () => {
    onConfirm(positionen.map(p => ({ positionIndex: p.positionIndex, seriennummern: auswahl[p.positionIndex] ?? [], ...(fehlt(p) > 0 ? { ohneSeriennummer: true } : {}) })))
  }

  return (
    <Modal open={open} onClose={onClose} title={title} size="lg">
      <div className="space-y-4">
        {positionen.map(p => (
          <PositionPicker
            key={p.positionIndex}
            pos={p}
            gewaehlt={auswahl[p.positionIndex] ?? []}
            erfassen={erfassen}
            autoFocus={p === positionen[0]}
            ohne={!!ohne[p.positionIndex]}
            onOhne={(an) => setOhne(prev => ({ ...prev, [p.positionIndex]: an }))}
            onChange={(serials) => setPos(p.positionIndex, serials)}
          />
        ))}
        {fehler && <p className="text-sm text-red-600" role="alert">{fehler}</p>}
        <div className="flex gap-2 justify-end pt-1 border-t border-line">
          <Button variant="secondary" onClick={onClose}>Abbrechen</Button>
          <Button onClick={handleConfirm} disabled={!alleVollstaendig} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function PositionPicker({
  pos,
  gewaehlt,
  erfassen,
  autoFocus,
  ohne,
  onOhne,
  onChange,
}: {
  pos:      SerialPos
  gewaehlt: string[]
  erfassen: boolean
  autoFocus: boolean
  ohne:     boolean
  onOhne:   (an: boolean) => void
  onChange: (serials: string[]) => void
}) {
  const soll = Math.round(pos.menge)
  const query = useQuery({
    queryKey: ['seriennummern', pos.artikelId, 'verfuegbar'],
    queryFn:  () => seriennummerApi.list({ artikelId: pos.artikelId, status: 'verfuegbar' }),
  })
  // Eigene Nummern des Lieferscheins sind am Server noch verkauft, hier aber weiter wählbar
  const frei = [...new Set([...(pos.vorgabe ?? []), ...(query.data ?? []).map(s => s.seriennummer)])]

  const toggle = (sn: string) => {
    if (gewaehlt.includes(sn)) { onChange(gewaehlt.filter(x => x !== sn)); return }
    if (gewaehlt.length >= soll) return  // nicht mehr als die Menge wählen
    onChange([...gewaehlt, sn])
  }

  const ok = gewaehlt.length === soll

  // Eintippen/Scannen: Enter übernimmt; mehrere Nummern auf einmal (eingefügte Liste) werden getrennt
  const [eingabe, setEingabe] = useState('')
  const [hinweis, setHinweis] = useState<string | null>(null)
  const uebernehmen = () => {
    const neu = [...new Set(eingabe.split(/[\n\t;,]+/).map(s => s.trim()).filter(Boolean))].filter(sn => !gewaehlt.includes(sn))
    setHinweis(null)
    if (neu.length === 0) { if (eingabe.trim()) setHinweis('Diese Nummer ist schon gewählt.'); setEingabe(''); return }
    if (gewaehlt.length + neu.length > soll) { setHinweis(`Es werden nur ${soll} Seriennummer${soll === 1 ? '' : 'n'} gebraucht.`); return }
    onChange([...gewaehlt, ...neu])
    setEingabe('')
  }
  const imPool = new Set(frei)
  const getippt = gewaehlt.filter(sn => !imPool.has(sn))

  return (
    <div className="rounded-lg border border-line p-3">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-semibold text-ink">{pos.bezeichnung}</p>
        <span className={`text-xs font-medium ${ok ? 'text-green-700' : 'text-ink-muted'}`}>
          {gewaehlt.length} / {soll} gewählt
        </span>
      </div>
      {erfassen && (
        <div className="mb-2 space-y-1.5">
          <div className="flex gap-2">
            <input
              value={eingabe}
              autoFocus={autoFocus}
              disabled={ok}
              maxLength={2000}
              onChange={e => { setEingabe(e.target.value); setHinweis(null) }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); uebernehmen() } }}
              aria-label={`Seriennummer für ${pos.bezeichnung}`}
              placeholder={ok ? 'Vollständig' : 'Seriennummer eintippen oder scannen, Enter'}
              className="flex-1 rounded-md border border-line-strong px-3 py-1.5 text-sm font-mono disabled:bg-panel-2"
            />
            <Button size="sm" variant="secondary" onClick={uebernehmen} disabled={ok || !eingabe.trim()}>Übernehmen</Button>
          </div>
          {hinweis && <p className="text-xs text-red-600">{hinweis}</p>}
          {getippt.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {getippt.map(sn => (
                <button key={sn} type="button" onClick={() => toggle(sn)} title="Entfernen"
                        className="rounded-md border border-brand-600 bg-brand-600 px-2.5 py-1 text-xs font-mono text-white">
                  {sn} ×
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {erfassen && frei.length === 0 ? null : frei.length === 0 ? (
        <p className="text-xs text-red-600">Für diesen Artikel ist keine Seriennummer auf Lager erfasst.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
          {frei.map(sn => (
            <button
              key={sn}
              type="button"
              onClick={() => toggle(sn)}
              className={`px-2.5 py-1 rounded-md border text-xs font-mono transition ${
                gewaehlt.includes(sn)
                  ? 'bg-brand-600 border-brand-600 text-white'
                  : 'border-line-strong text-ink hover:border-brand-400'
              }`}
            >
              {sn}
            </button>
          ))}
        </div>
      )}
      {gewaehlt.length < soll && (
        <label className="mt-2 flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={ohne} onChange={e => onOhne(e.target.checked)} />
          {gewaehlt.length === 0 ? 'Ohne Seriennummer ausgeben' : `${soll - gewaehlt.length} Stück ohne Seriennummer ausgeben`}
        </label>
      )}
    </div>
  )
}
