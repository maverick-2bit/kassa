/**
 * „Dieses Gerät sichern": legt den Geräte-Schlüssel an (Windows Hello, Face ID, Fingerabdruck). Danach kommt das Gerät
 * auch mit geleertem Browser ohne neuen Einrichtungs-Code wieder hinein.
 *
 * Zwei Stellen: als Zeile über der Kassa, solange ein Admin an einem ungesicherten Gerät sitzt, und dauerhaft unter
 * Einstellungen → Geräte.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getAuth } from '../lib/auth'
import { geraetKannSchluessel, schluesselEinrichten } from '../lib/geraeteSchluessel'
import { GERAETE_SCHLUESSEL, useGeraeteFreigabe } from '../lib/useGeraeteFreigabe'
import { Button } from './ui/Button'

const KEY_SPAETER = 'kassa:geraetSichernSpaeter'

export function useGeraetSichern(aktiv = true) {
  const qc      = useQueryClient()
  const liste   = useGeraeteFreigabe(aktiv)
  const eigenes = liste.data?.geraete.find(g => g.dieses)
  const kann    = useQuery({
    queryKey: ['geraet-kann-schluessel'],
    queryFn:  geraetKannSchluessel,
    enabled:  !!liste.data?.schluesselMoeglich,
    staleTime: Infinity,
  })
  const einrichten = useMutation({
    mutationFn: schluesselEinrichten,
    onSuccess:  () => qc.invalidateQueries({ queryKey: GERAETE_SCHLUESSEL }),
  })
  return { moeglich: !!eigenes && kann.data === true, gesichert: !!eigenes?.hatSchluessel, einrichten }
}

const meldung = (err: unknown) => (err instanceof Error ? err.message : 'Das hat nicht geklappt')

/** Zeile über der Kassa — nur für Admins, wegklickbar */
export function GeraetSichernBanner() {
  const istAdmin = getAuth()?.user.rolle === 'admin'
  const [spaeter, setSpaeter] = useState(() => localStorage.getItem(KEY_SPAETER) !== null)
  const { moeglich, gesichert, einrichten } = useGeraetSichern(istAdmin && !spaeter)

  if (!istAdmin || spaeter || !moeglich || gesichert) return null
  return (
    <div data-testid="geraet-sichern-banner" className="border-b border-brand-200 bg-brand-50 text-brand-900">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm">
        <p className="min-w-[14rem] flex-1">
          <strong>Nie wieder Geräte-Code:</strong> Sichere dieses Gerät einmal mit Windows Hello, Face ID oder
          Fingerabdruck. Dann bleibt es freigegeben, auch wenn der Browser geleert wird.
          {einrichten.isError && <span role="alert" className="block text-red-700">{meldung(einrichten.error)}</span>}
        </p>
        <Button size="sm" loading={einrichten.isPending} onClick={() => einrichten.mutate()}>Jetzt sichern</Button>
        <Button
          size="sm" variant="secondary"
          onClick={() => { localStorage.setItem(KEY_SPAETER, new Date().toISOString()); setSpaeter(true) }}
        >
          Später
        </Button>
      </div>
    </div>
  )
}

/** Einstellungen → Geräte */
export function GeraetSichernKarte() {
  const { moeglich, gesichert, einrichten } = useGeraetSichern()
  if (!moeglich) return null
  return (
    <div data-testid="geraet-sichern" className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-4 py-3">
      <div className="min-w-[14rem] flex-1 text-sm">
        <p className="font-medium text-ink">{gesichert ? '✓ Dieses Gerät ist gesichert' : 'Dieses Gerät sichern'}</p>
        <p className="text-xs text-ink-muted">
          {gesichert
            ? 'Wird der Browser geleert, reicht bei der Anmeldung Windows Hello, Face ID oder Fingerabdruck.'
            : 'Mit Windows Hello, Face ID oder Fingerabdruck. Dann braucht es keinen neuen Code, wenn der Browser geleert wird.'}
        </p>
        {einrichten.isError && <p role="alert" className="text-xs text-red-600">{meldung(einrichten.error)}</p>}
      </div>
      <Button size="sm" variant={gesichert ? 'secondary' : 'primary'} loading={einrichten.isPending} onClick={() => einrichten.mutate()}>
        {gesichert ? 'Neu einrichten' : 'Jetzt sichern'}
      </Button>
    </div>
  )
}
