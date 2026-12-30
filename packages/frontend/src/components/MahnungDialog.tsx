/** Mahnung: überfällige Rechnungen eines Kunden auswählen, vermerken und als Brief drucken. */

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { OffenerPostenResponse } from '@kassa/shared'
import { formatDatumDe, MAHNSTUFEN } from '@kassa/shared'
import { offenerPostenApi } from '../lib/api'
import { getAuth } from '../lib/auth'
import { mahnungBrief } from '../lib/beleg-brief'
import { oeffneDruckfenster } from '../lib/druckfenster'
import { fehlerText } from '../lib/fehler'
import { formatPreis } from '../lib/format'
import { postenBeleg, ueberfaellig } from '../lib/offene-rechnungen-druck'
import { ladeRechnungMandant } from '../lib/rechnung-mandant'
import { useBelegeNeuLaden } from './LieferscheinAktionen'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { Input } from './ui/Input'
import { Modal } from './ui/Modal'
import { Select } from './ui/Select'

const letzteStufe = (op: OffenerPostenResponse) => Math.max(0, ...op.mahnungen.map(m => m.stufe))

/** „1. Mahnung am 03.02.2027" */
export function mahnungText(op: OffenerPostenResponse): string {
  const m = op.mahnungen.at(-1)
  return m ? `${MAHNSTUFEN[m.stufe - 1]} am ${formatDatumDe(m.datum)}` : ''
}

export function MahnungDialog({ posten, heute, onClose }: { posten: OffenerPostenResponse; heute: string; onClose: () => void }) {
  const neuLaden = useBelegeNeuLaden()
  const alle = useQuery({
    queryKey: ['offene-posten', 'mahnung', posten.kundeId],
    queryFn:  () => offenerPostenApi.list({ kundeId: posten.kundeId!, status: 'unbezahlt' }),
    staleTime: 0,
  })
  const faellige = (alle.data ?? []).filter(op => ueberfaellig(op, heute)).sort((a, b) => a.datum.localeCompare(b.datum))
  const [ohne,  setOhne]  = useState<ReadonlySet<string>>(new Set())
  const [stufe, setStufe] = useState(Math.min(MAHNSTUFEN.length, letzteStufe(posten) + 1))
  const [frist, setFrist] = useState(() => new Date(Date.parse(`${heute}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10))
  const gewaehlt = faellige.filter(op => !ohne.has(op.id))

  const mahnen = useMutation({
    mutationFn: async () => {
      const mandant = await ladeRechnungMandant(getAuth()!.mandant)
      const stand   = await offenerPostenApi.mahnung({ postenIds: gewaehlt.map(op => op.id), stufe })
      return mahnungBrief(stand, { stufe, heute, zahlbarBis: frist }, postenBeleg, mandant)
    },
    onSuccess: (html) => { oeffneDruckfenster(html); neuLaden(); onClose() },
  })

  return (
    <Modal open onClose={onClose} title={`Mahnung an ${posten.kunde?.bezeichnung ?? 'Kunde'}`}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (gewaehlt.length > 0) mahnen.mutate() }}>
        {alle.isLoading ? <p className="text-sm text-ink-muted">Wird geladen…</p> : (
          <ul className="max-h-60 divide-y divide-line overflow-auto rounded-lg border border-line">
            {faellige.map(op => (
              <li key={op.id}>
                <label className="flex items-center gap-3 px-3 py-2 text-sm">
                  <input type="checkbox" className="h-4 w-4" checked={!ohne.has(op.id)} onChange={() => setOhne(alt => {
                    const neu = new Set(alt)
                    if (!neu.delete(op.id)) neu.add(op.id)
                    return neu
                  })} />
                  <span className="min-w-0 flex-1 text-ink">{postenBeleg(op)}
                    <span className="block text-xs text-ink-muted">fällig {formatDatumDe(op.faelligAm!)}{op.mahnungen.length > 0 ? ` · ${mahnungText(op)}` : ''}</span></span>
                  <span className="font-mono text-ink">{formatPreis(op.restCent)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <Field label="Stufe" htmlFor="mahnung-stufe">
          <Select id="mahnung-stufe" value={String(stufe)} onChange={e => setStufe(Number(e.target.value))}>
            {MAHNSTUFEN.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
          </Select>
        </Field>
        <Field label="Zahlbar bis" htmlFor="mahnung-frist">
          <Input id="mahnung-frist" type="date" required min={heute} value={frist} onChange={e => setFrist(e.target.value)} />
        </Field>
        {(mahnen.error ?? alle.error) && <p className="text-sm text-red-600" role="alert">{fehlerText(mahnen.error ?? alle.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Abbrechen</Button>
          <Button type="submit" loading={mahnen.isPending} disabled={gewaehlt.length === 0 || !frist}>Mahnung drucken</Button>
        </div>
      </form>
    </Modal>
  )
}
