/** Rechnung aus offenen Lieferscheinen und Storno eines Lieferscheins — für Auftrag und Auftragsbelege gleich. */

import { useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SammelrechnungResponse } from '@kassa/shared'
import { formatBelegnummer } from '@kassa/shared'
import { lieferscheinApi, sammelrechnungApi } from '../lib/api'
import { heuteKalendertag } from '../lib/geschaeftstag'
import { datumWarnungen, DatumWarnungDialog, gueltigesDatum, RechnungsdatumFeld } from './Rechnungsdatum'

const BETROFFEN = ['auftraege', 'angebote', 'lieferscheine', 'archiv-angebote', 'archiv-lieferscheine', 'archiv-rechnungen', 'seriennummern', 'artikel', 'offene-posten', 'beleg-suche', 'kunde-lieferscheine', 'wartungsvertraege', 'dashboard-offene-posten']

export function useBelegeNeuLaden() {
  const qc = useQueryClient()
  return () => { for (const key of BETROFFEN) void qc.invalidateQueries({ queryKey: [key] }) }
}

export interface Verrechnen {
  mutate:    (lieferscheinIds: string[]) => void
  isPending: boolean
  /** Datum unvollständig: Knopf sperren */
  gesperrt:  boolean
  /** Echte Fehler; die Rückfrage zum Datum steht in `dialog` */
  error:     unknown
  reset:     () => void
  /** Datumsfeld neben dem Knopf */
  feld:      ReactNode
  dialog:    ReactNode
}

export function useVerrechnen(onFertig: (sr: SammelrechnungResponse) => void): Verrechnen {
  const neuLaden = useBelegeNeuLaden()
  // null = heute; so bleibt ein über Mitternacht offenes Fenster richtig
  const [gewaehlt, setGewaehlt] = useState<string | null>(null)
  const datum = gewaehlt ?? heuteKalendertag()
  const m = useMutation({
    mutationFn: ({ ids, trotzdem }: { ids: string[]; trotzdem: boolean }) =>
      sammelrechnungApi.create({ lieferscheinIds: ids, datum, ...(trotzdem ? { trotzdem } : {}) }),
    onSuccess:  (sr) => { setGewaehlt(null); neuLaden(); onFertig(sr) },
  })
  const [warnungen, setWarnungen] = useState<string[] | null>(null)
  const buche = (ids: string[], trotzdem: boolean) => m.mutate({ ids, trotzdem }, { onSettled: (_sr, err) => setWarnungen(datumWarnungen(err)) })
  return {
    mutate:    (ids) => buche(ids, false),
    isPending: m.isPending,
    gesperrt:  !gueltigesDatum(datum),
    error:     datumWarnungen(m.error) ? null : m.error,
    reset:     () => { m.reset(); setWarnungen(null); setGewaehlt(null) },
    feld:      <RechnungsdatumFeld datum={datum} onChange={setGewaehlt} />,
    dialog:    <DatumWarnungDialog warnungen={warnungen} datum={datum} loading={m.isPending}
                                   onAbbrechen={() => setWarnungen(null)} onTrotzdem={() => { if (m.variables) buche(m.variables.ids, true) }} />,
  }
}

export function useLieferscheinStorno(onFertig?: () => void) {
  const neuLaden = useBelegeNeuLaden()
  return useMutation({
    mutationFn: async (ls: { id: string; nummer: number }) => {
      const text = `Lieferschein ${formatBelegnummer('lieferschein', ls.nummer)} stornieren? Ware und Seriennummern kommen zurück ins Lager.`
      if (!window.confirm(text)) return false
      await lieferscheinApi.stornieren(ls.id)
      return true
    },
    onSuccess: (gemacht) => { if (gemacht) { neuLaden(); onFertig?.() } },
  })
}
