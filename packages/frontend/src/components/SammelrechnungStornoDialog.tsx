import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { formatBelegnummer } from '@kassa/shared'
import type { SammelrechnungResponse } from '@kassa/shared'
import { sammelrechnungApi } from '../lib/api'
import { useBelegeNeuLaden } from './LieferscheinAktionen'
import { Modal } from './ui/Modal'

/**
 * Rechnung stornieren. Die Rechnung bleibt mit ihrer Nummer als „storniert" erhalten; die Lieferscheine werden wieder
 * offen oder auf Wunsch mitstorniert (Ware und Seriennummern zurück ins Lager). Ging die Rechnung per Mail raus, bekommt der Kunde automatisch die Stornorechnung.
 */
export function SammelrechnungStornoDialog({ rechnung, onClose, onFertig }: {
  rechnung: SammelrechnungResponse | null
  onClose:  () => void
  onFertig?: (sr: SammelrechnungResponse) => void
}) {
  const neuLaden = useBelegeNeuLaden()
  const [grund, setGrund] = useState('')
  const [mitLieferschein, setMitLieferschein] = useState(false)
  useEffect(() => { setGrund(''); setMitLieferschein(false) }, [rechnung?.id])

  const stornieren = useMutation({
    mutationFn: () => sammelrechnungApi.stornieren(rechnung!.id, {
      ...(grund.trim() ? { grund: grund.trim() } : {}), ...(mitLieferschein ? { lieferscheineStornieren: true } : {}),
    }),
    onSuccess: (sr) => {
      neuLaden()
      onFertig?.(sr)
      onClose()
    },
  })

  const warPerMail = !!rechnung?.emailVersandtAm
  const mehrere    = (rechnung?.lieferscheine.length ?? 0) !== 1
  // Wartungslieferscheine gehören zum Vertrag und bleiben immer offen
  const stornierbar = rechnung?.lieferscheine.some(l => !l.wartungsvertragId) ?? false

  return (
    <Modal
      open={rechnung !== null}
      onClose={onClose}
      title={rechnung ? `${formatBelegnummer('rechnung', rechnung.nummer)} stornieren` : ''}
    >
      {rechnung && (
        <div className="space-y-3">
          <p className="text-sm text-ink">
            Die Rechnung bleibt mit ihrer Nummer als <strong>storniert</strong> erhalten und bekommt eine Stornorechnung.
            Ein dazugehöriger offener Posten entfällt.{!stornierbar && ' Die Lieferscheine werden wieder offen und können neu verrechnet werden.'}
          </p>
          {stornierbar && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-medium text-ink">{mehrere ? `Die ${rechnung.lieferscheine.length} Lieferscheine` : 'Der Lieferschein'}</legend>
              {([
                [false, 'Wieder offen', 'Die Ware bleibt beim Kunden. Du kannst neu verrechnen.'],
                [true, 'Auch stornieren', 'Die Ware kommt zurück: Lagerstand und Seriennummern werden wieder gutgeschrieben.'],
              ] as const).map(([wert, titel, text]) => (
                <label key={titel} className="flex cursor-pointer gap-2 rounded-md border border-line px-3 py-2 text-sm">
                  <input type="radio" name="storno-lieferschein" className="mt-1" checked={mitLieferschein === wert} onChange={() => setMitLieferschein(wert)} />
                  <span><strong className="text-ink">{titel}</strong><span className="block text-xs text-ink-muted">{text}</span></span>
                </label>
              ))}
            </fieldset>
          )}
          {warPerMail && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Die Rechnung wurde per Mail an <strong>{rechnung.emailEmpfaenger}</strong> verschickt. Der Kunde bekommt jetzt
              automatisch ein Mail mit der Stornorechnung.
            </p>
          )}
          <label className="block">
            <span className="text-xs font-medium text-ink">Grund (intern, steht nicht im Mail)</span>
            <textarea
              value={grund}
              onChange={e => setGrund(e.target.value)}
              maxLength={500}
              rows={2}
              className="mt-0.5 w-full rounded-md border border-line-strong px-3 py-2 text-sm"
            />
          </label>
          {stornieren.isError && (
            <p className="text-sm text-red-600" role="alert">
              {stornieren.error instanceof Error ? stornieren.error.message : String(stornieren.error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2"
            >
              Abbrechen
            </button>
            <button
              type="button"
              disabled={stornieren.isPending}
              onClick={() => stornieren.mutate()}
              className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            >
              {stornieren.isPending ? 'Wird storniert…' : 'Jetzt stornieren'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}
