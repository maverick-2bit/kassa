/** Zahlungseingang zu einer Rechnung oder einem offenen Posten: Datum und Betrag, vorgeschlagen sind heute und der ganze Rest. */

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { Zahlungseingang } from '@kassa/shared'
import { formatDatumDe } from '@kassa/shared'
import { offenerPostenApi } from '../lib/api'
import { fehlerText } from '../lib/fehler'
import { formatPreis } from '../lib/format'
import { leseZahl } from '../lib/positionen'
import { useBelegeNeuLaden } from './LieferscheinAktionen'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { Input } from './ui/Input'
import { Modal } from './ui/Modal'

export interface ZahlbarerPosten { id: string; titel: string; bezahltCent: number; restCent: number }

const heute = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date())
const euro  = (cent: number) => (cent / 100).toFixed(2).replace('.', ',')

/** „15.01.2027" bzw. „10.01.2027 (50,00 €), 15.01.2027 (70,00 €)" */
export function zahlungenText(zahlungen: Zahlungseingang[]): string {
  if (zahlungen.length === 1) return formatDatumDe(zahlungen[0]!.datum)
  return zahlungen.map(z => `${formatDatumDe(z.datum)} (${formatPreis(z.betragCent)})`).join(', ')
}

export function ZahlungDialog({ posten, onClose, onFertig }: { posten: ZahlbarerPosten | null; onClose: () => void; onFertig?: () => void }) {
  return posten ? <Formular key={posten.id} posten={posten} onClose={onClose} onFertig={onFertig} /> : null
}

function Formular({ posten, onClose, onFertig }: { posten: ZahlbarerPosten; onClose: () => void; onFertig?: (() => void) | undefined }) {
  const neuLaden = useBelegeNeuLaden()
  const [betrag, setBetrag] = useState(euro(posten.restCent))
  const [datum,  setDatum]  = useState(heute)
  const speichern = useMutation({
    mutationFn: (zahlungCent: number) => offenerPostenApi.zahlung(posten.id, { zahlungCent, datum }),
    onSuccess:  () => { neuLaden(); onFertig?.(); onClose() },
  })
  const cent   = Math.round((leseZahl(betrag) ?? 0) * 100)
  const gueltig = cent > 0 && cent <= posten.restCent && !!datum && datum <= heute()

  return (
    <Modal open onClose={onClose} title={`${posten.titel}: Zahlungseingang`}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (gueltig) speichern.mutate(cent) }}>
        <p className="flex justify-between rounded-lg border border-line bg-panel-2 px-4 py-3 text-sm">
          <span className="text-ink-muted">Noch offen{posten.bezahltCent > 0 ? ` (${formatPreis(posten.bezahltCent)} schon bezahlt)` : ''}</span>
          <strong className="font-mono text-ink">{formatPreis(posten.restCent)}</strong>
        </p>
        <Field label="Eingegangen am" htmlFor="zahlung-datum">
          <Input id="zahlung-datum" type="date" max={heute()} value={datum} onChange={e => setDatum(e.target.value)} />
        </Field>
        <Field label="Betrag (€)" htmlFor="zahlung-betrag">
          <Input id="zahlung-betrag" inputMode="decimal" value={betrag} onChange={e => setBetrag(e.target.value)} />
        </Field>
        {cent > posten.restCent && <p className="text-sm text-red-600">Mehr als offen ist, lässt sich nicht erfassen.</p>}
        {speichern.isError && <p className="text-sm text-red-600" role="alert">{fehlerText(speichern.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Abbrechen</Button>
          <Button type="submit" loading={speichern.isPending} disabled={!gueltig}>
            {cent > 0 && cent < posten.restCent ? 'Teilzahlung speichern' : 'Als bezahlt markieren'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/** Irrtümlich erfasst: letzte Zahlung nach Rückfrage zurücknehmen */
export function useZahlungZuruecknehmen(onFertig?: () => void) {
  const neuLaden = useBelegeNeuLaden()
  return useMutation({
    mutationFn: async (postenId: string) => {
      if (!window.confirm('Die zuletzt erfasste Zahlung zurücknehmen? Der Betrag ist dann wieder offen.')) return false
      await offenerPostenApi.zahlungZuruecknehmen(postenId)
      return true
    },
    onSuccess: (gemacht) => { if (gemacht) { neuLaden(); onFertig?.() } },
  })
}
