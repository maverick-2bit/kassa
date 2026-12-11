/**
 * Anmeldung auf einem noch nicht freigegebenen Handy (Kassen im Internet, GERAETE_FREIGABE=true): Ein Admin erzeugt
 * an der Kassa unter Einstellungen → Geräte einen Code, hier wird er eingegeben. Danach läuft die Anmeldung weiter.
 */

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { authApi } from '../lib/api'
import { setGeraetToken } from '../lib/auth'

export function GeraetFreigeben({ onFreigegeben, onAbbrechen }: { onFreigegeben: () => void; onAbbrechen: () => void }) {
  const [code, setCode] = useState('')
  const einloesen = useMutation({
    mutationFn: authApi.geraetFreigeben,
    onSuccess:  ({ geraetToken }) => { setGeraetToken(geraetToken); onFreigegeben() },
  })

  return (
    <div className="min-h-screen bg-surface flex flex-col items-center justify-center p-6">
      <form
        data-testid="geraet-freigeben"
        onSubmit={(e) => { e.preventDefault(); if (code.length === 6) einloesen.mutate(code) }}
        className="w-full max-w-xs space-y-5"
      >
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-black text-ink">Handy freigeben</h1>
          <p className="text-sm text-ink-muted">
            Dieses Handy ist noch nicht freigegeben. Den Code erzeugt der Chef an der Kassa unter{' '}
            <strong>Einstellungen → Geräte</strong>. Er gilt 10 Minuten.
          </p>
        </div>
        <input
          aria-label="Code zur Gerätefreigabe"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          placeholder="000000"
          value={code}
          onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); einloesen.reset() }}
          className="w-full rounded-2xl border-2 border-line bg-panel p-4 text-center font-mono text-3xl tracking-[0.3em] text-ink focus:border-brand-400 focus:outline-none"
        />
        {einloesen.isError && (
          <p role="alert" className="text-center text-sm font-medium text-red-500">
            {einloesen.error instanceof Error ? einloesen.error.message : 'Code ungültig'}
          </p>
        )}
        <button
          type="submit"
          disabled={code.length !== 6 || einloesen.isPending}
          className="w-full rounded-2xl bg-brand-600 py-4 text-lg font-black text-white transition active:scale-95 disabled:opacity-50"
        >
          Freigeben
        </button>
        <button type="button" onClick={onAbbrechen} className="block w-full text-center text-sm text-ink-muted">
          Zurück zur PIN
        </button>
      </form>
    </div>
  )
}
