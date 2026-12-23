/**
 * Anmeldung auf einem noch nicht freigegebenen Gerät (Kassen im Internet, GERAETE_FREIGABE=true): Ein Admin erzeugt
 * unter Einstellungen → Geräte einen Code, hier wird er eingegeben. Danach läuft die Anmeldung weiter.
 *
 * Wurde das Gerät schon einmal gesichert (GeraetSichern.tsx) und nur der Browser geleert, geht es ohne Code: Windows
 * Hello, Face ID oder Fingerabdruck.
 */

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { geraeteApi } from '../lib/api'
import { getAuth, setGeraetToken } from '../lib/auth'
import { mitSchluesselAusweisen, schluesselUnterstuetzt } from '../lib/geraeteSchluessel'
import { Button } from './ui/Button'
import { Input } from './ui/Input'

export function GeraetFreigeben({ onFreigegeben, onAbbrechen }: {
  /** Bekommt das neue Geräte-Merkmal — die Anmeldung damit wiederholen */
  onFreigegeben: (geraetToken: string) => void
  onAbbrechen:   () => void
}) {
  const [code, setCode] = useState('')
  const fertig = ({ geraetToken }: { geraetToken: string }) => {
    // Läuft noch die Sitzung eines anderen Betriebs („Weiteren Mandanten anmelden"), gehört das gespeicherte
    // Merkmal zu diesem — dann schreibt es erst die geglückte Anmeldung
    if (!getAuth()) setGeraetToken(geraetToken)
    onFreigegeben(geraetToken)
  }
  const einloesen = useMutation({ mutationFn: geraeteApi.einloesen, onSuccess: fertig })
  const ausweisen = useMutation({ mutationFn: mitSchluesselAusweisen, onSuccess: fertig })

  return (
    <form
      data-testid="geraet-freigeben"
      onSubmit={(e) => { e.preventDefault(); if (code.length === 6) einloesen.mutate(code) }}
      className="rounded-xl border border-line bg-panel p-6 shadow-sm space-y-4"
    >
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-ink">Dieses Gerät ist noch nicht freigegeben</h2>
      </div>
      {schluesselUnterstuetzt() && (
        <div className="space-y-2 border-b border-line pb-4">
          <p className="text-sm text-ink-muted">Dieses Gerät schon einmal gesichert? Dann geht es ohne Code:</p>
          <Button type="button" className="w-full" loading={ausweisen.isPending} onClick={() => ausweisen.mutate()}>
            Windows Hello, Face ID oder Fingerabdruck
          </Button>
          {ausweisen.isError && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-center text-xs text-red-700">
              {ausweisen.error instanceof Error ? ausweisen.error.message : 'Das hat nicht geklappt'}
            </div>
          )}
        </div>
      )}
      <div className="space-y-1">
        <p className="text-sm text-ink-muted">
          Ein Administrator erzeugt an einem freigegebenen Gerät unter <strong>Einstellungen → Geräte</strong> einen
          Code. Er gilt 10 Minuten und nur einmal. Kommt der Code aus dem Serviceportal: erst eingeben, wenn er dort
          angezeigt wird.
        </p>
      </div>
      <Input
        aria-label="Code zur Gerätefreigabe"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        placeholder="000000"
        value={code}
        onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); einloesen.reset() }}
        className="text-center font-mono text-2xl tracking-[0.3em]"
      />
      {einloesen.isError && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-center text-xs text-red-700">
          {einloesen.error instanceof Error ? einloesen.error.message : 'Code ungültig'}
        </div>
      )}
      <Button type="submit" className="w-full" disabled={code.length !== 6} loading={einloesen.isPending}>Gerät freigeben</Button>
      <button type="button" onClick={onAbbrechen} className="block w-full text-center text-xs text-brand-600 hover:underline">
        Zurück zur Anmeldung
      </button>
    </form>
  )
}
