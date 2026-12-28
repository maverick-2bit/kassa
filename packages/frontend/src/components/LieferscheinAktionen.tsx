/** Rechnung aus offenen Lieferscheinen und Storno eines Lieferscheins — für Auftrag und Auftragsbelege gleich. */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SammelrechnungResponse } from '@kassa/shared'
import { formatBelegnummer } from '@kassa/shared'
import { lieferscheinApi, sammelrechnungApi } from '../lib/api'

const BETROFFEN = ['auftraege', 'angebote', 'lieferscheine', 'archiv-angebote', 'archiv-lieferscheine', 'archiv-rechnungen', 'seriennummern', 'artikel', 'offene-posten', 'beleg-suche', 'kunde-lieferscheine', 'wartungsvertraege', 'dashboard-offene-posten']

export function useBelegeNeuLaden() {
  const qc = useQueryClient()
  return () => { for (const key of BETROFFEN) void qc.invalidateQueries({ queryKey: [key] }) }
}

export function useVerrechnen(onFertig: (sr: SammelrechnungResponse) => void) {
  const neuLaden = useBelegeNeuLaden()
  return useMutation({
    mutationFn: (lieferscheinIds: string[]) => sammelrechnungApi.create({ lieferscheinIds }),
    onSuccess:  (sr) => { neuLaden(); onFertig(sr) },
  })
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
