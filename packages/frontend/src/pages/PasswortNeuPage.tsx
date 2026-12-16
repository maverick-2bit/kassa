/**
 * Ziel des Links aus der Mail „Passwort vergessen": /passwort-neu?schluessel=…
 * Öffentlich (ohne Anmeldung). Der Schlüssel gilt einmal und kurz; danach geht es zur Anmeldung.
 */

import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { authApi } from '../lib/api'
import { Button } from '../components/ui/Button'
import { NeuesPasswortFelder, neuesPasswortFehler } from '../components/PasswortAendern'

export function PasswortNeuPage() {
  const [params] = useSearchParams()
  const schluessel = params.get('schluessel') ?? ''
  const [neu, setNeu]                   = useState('')
  const [wiederholung, setWiederholung] = useState('')
  const [pruefung, setPruefung]         = useState<string | null>(null)

  const mutation = useMutation({ mutationFn: authApi.passwortNeu })

  const absenden = (e: FormEvent) => {
    e.preventDefault()
    const f = neuesPasswortFehler(neu, wiederholung)
    setPruefung(f)
    if (!f) mutation.mutate({ schluessel, passwort: neu })
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-panel-2">
      <div className="w-full max-w-md rounded-xl bg-panel shadow-sm border border-line p-6 space-y-4">
        <h1 className="text-xl font-bold text-ink">Neues Passwort festlegen</h1>

        {!schluessel ? (
          <p className="text-sm text-ink-muted">
            Der Link ist unvollständig. Bitte den Link aus der Mail vollständig öffnen oder auf der Anmeldeseite unter
            „Passwort vergessen?" einen neuen anfordern.
          </p>
        ) : mutation.isSuccess ? (
          <div className="space-y-4" data-testid="passwort-neu-fertig">
            <p className="text-sm text-ink">Dein neues Passwort ist gespeichert. Du kannst dich jetzt damit anmelden.</p>
            <Button className="w-full" onClick={() => window.location.assign('/login')}>Zur Anmeldung</Button>
          </div>
        ) : (
          <form onSubmit={absenden} className="space-y-4" noValidate>
            <NeuesPasswortFelder
              neu={neu} wiederholung={wiederholung} onNeu={setNeu} onWiederholung={setWiederholung}
              fehler={pruefung} autoFocus
            />
            {mutation.error && (
              <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {mutation.error instanceof Error ? mutation.error.message : 'Speichern fehlgeschlagen'}
              </div>
            )}
            <Button type="submit" loading={mutation.isPending} className="w-full">Passwort speichern</Button>
          </form>
        )}

        <p className="text-center text-xs">
          <a href="/login" className="text-brand-600 hover:underline">Zur Anmeldung</a>
        </p>
      </div>
    </div>
  )
}
