/**
 * Rechnungsdatum: Feld beim Erstellen, Änderung danach und die Rückfrage, wenn der Server etwas daran auffällig findet
 * (Reihenfolge der Nummern, anderer Monat, schon versendet). Gebucht werden kann es trotzdem.
 */

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { SammelrechnungResponse } from '@kassa/shared'
import { DATUM_WARNUNG_CODE, formatBelegnummer, formatDatumDe } from '@kassa/shared'
import { ApiError, sammelrechnungApi } from '../lib/api'
import { fehlerText } from '../lib/fehler'
import { heuteKalendertag, kalendertagVon } from '../lib/geschaeftstag'
import { useBelegeNeuLaden } from './LieferscheinAktionen'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { Input } from './ui/Input'
import { Modal } from './ui/Modal'

export const gueltigesDatum = (d: string) => /^20\d{2}-\d{2}-\d{2}$/.test(d)

/** Warnungen des Servers, wenn er eine Bestätigung verlangt; sonst null */
export const datumWarnungen = (err: unknown): string[] | null =>
  err instanceof ApiError && err.code === DATUM_WARNUNG_CODE ? err.message.split('\n') : null

function Warnliste({ warnungen }: { warnungen: string[] }) {
  return (
    <ul className="list-disc space-y-1 rounded-md border border-amber-300 bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-900" role="alert" data-testid="datum-warnungen">
      {warnungen.map(w => <li key={w}>{w}</li>)}
    </ul>
  )
}

export function RechnungsdatumFeld({ datum, onChange }: { datum: string; onChange: (datum: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-ink-muted">
      <span className="whitespace-nowrap">Rechnungsdatum</span>
      <Input type="date" value={datum} onChange={e => onChange(e.target.value)} className="w-40" />
    </label>
  )
}

export function DatumWarnungDialog({ warnungen, datum, loading, onAbbrechen, onTrotzdem }: {
  warnungen: string[] | null; datum: string; loading: boolean; onAbbrechen: () => void; onTrotzdem: () => void
}) {
  return (
    <Modal open={warnungen !== null} onClose={onAbbrechen} title="Rechnungsdatum prüfen">
      <div className="space-y-4">
        <p className="text-sm text-ink">Beim Rechnungsdatum {gueltigesDatum(datum) ? formatDatumDe(datum) : ''} fällt etwas auf:</p>
        <Warnliste warnungen={warnungen ?? []} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onAbbrechen}>Abbrechen</Button>
          <Button type="button" loading={loading} onClick={onTrotzdem}>Trotzdem buchen</Button>
        </div>
      </div>
    </Modal>
  )
}

export function RechnungsdatumDialog({ rechnung, onClose, onFertig }: {
  rechnung: SammelrechnungResponse; onClose: () => void; onFertig: (sr: SammelrechnungResponse) => void
}) {
  const neuLaden = useBelegeNeuLaden()
  const bisher   = kalendertagVon(new Date(rechnung.datum))
  const [datum, setDatum] = useState(bisher)
  const aendern = useMutation({
    mutationFn: (trotzdem: boolean) => sammelrechnungApi.datum(rechnung.id, { datum, ...(trotzdem ? { trotzdem } : {}) }),
    onSuccess:  (sr) => { neuLaden(); onFertig(sr); onClose() },
  })
  const warnungen = datumWarnungen(aendern.error)
  return (
    <Modal open onClose={onClose} title={`Datum von Rechnung ${formatBelegnummer('rechnung', rechnung.nummer)} ändern`}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); aendern.mutate(warnungen !== null) }}>
        <Field label="Rechnungsdatum" htmlFor="rechnungsdatum-neu" hint={`Bisher ${formatDatumDe(bisher)} (heute ist der ${formatDatumDe(heuteKalendertag())}). Die Nummer bleibt gleich, die Fälligkeit rechnet ab dem neuen Datum.`}>
          <Input id="rechnungsdatum-neu" type="date" required value={datum} onChange={e => { setDatum(e.target.value); aendern.reset() }} />
        </Field>
        {warnungen && <Warnliste warnungen={warnungen} />}
        {aendern.error && !warnungen && <p className="text-sm text-red-600" role="alert">{fehlerText(aendern.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Abbrechen</Button>
          <Button type="submit" loading={aendern.isPending} disabled={!gueltigesDatum(datum) || datum === bisher}>{warnungen ? 'Trotzdem buchen' : 'Datum ändern'}</Button>
        </div>
      </form>
    </Modal>
  )
}
