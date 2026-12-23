import { useQuery } from '@tanstack/react-query'
import { geraeteApi } from './api'

export const GERAETE_SCHLUESSEL = ['app-geraete']

/** Freigegebene Geräte (nur Admins dürfen das abfragen) */
export function useGeraeteFreigabe(aktiv = true) {
  return useQuery({
    queryKey: GERAETE_SCHLUESSEL, queryFn: geraeteApi.liste, staleTime: 10_000, retry: false, enabled: aktiv,
  })
}
