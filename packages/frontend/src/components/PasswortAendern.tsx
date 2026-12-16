/**
 * Eigenes Passwort ändern — als Dialog (Name in der Kopfleiste) und als Pflicht-Seite nach einem Erstpasswort.
 *
 * Nach der Änderung gelten die bisherigen Anmeldungen des Kontos nicht mehr; diese bekommt einen frischen Token.
 */

import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { KASSA_PASSWORT_MIN_LAENGE } from '@kassa/shared'
import { authApi } from '../lib/api'
import { clearAuth, getAuth, nachPasswortAenderung } from '../lib/auth'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { Input } from './ui/Input'
import { Modal } from './ui/Modal'

/** Prüfung im Browser, bevor etwas zum Server geht — gilt für jede Eingabe eines neuen Passworts */
export function neuesPasswortFehler(neu: string, wiederholung: string): string | null {
  if (neu.length < KASSA_PASSWORT_MIN_LAENGE) return `Mindestens ${KASSA_PASSWORT_MIN_LAENGE} Zeichen`
  if (neu !== wiederholung) return 'Die beiden Eingaben sind nicht gleich'
  return null
}

/** Zwei Felder für das neue Passwort — mit Anzeige-Schalter, damit es am Handy nicht blind getippt werden muss */
export function NeuesPasswortFelder({ neu, wiederholung, onNeu, onWiederholung, fehler, autoFocus = false }: {
  neu: string
  wiederholung: string
  onNeu: (v: string) => void
  onWiederholung: (v: string) => void
  fehler: string | null
  autoFocus?: boolean
}) {
  const [zeigen, setZeigen] = useState(false)
  return (
    <>
      <Field label="Neues Passwort" htmlFor="neues-passwort" required hint={`Mindestens ${KASSA_PASSWORT_MIN_LAENGE} Zeichen`}>
        <Input
          id="neues-passwort" type={zeigen ? 'text' : 'password'} autoComplete="new-password" autoFocus={autoFocus}
          value={neu} onChange={e => onNeu(e.target.value)}
        />
      </Field>
      <Field label="Neues Passwort wiederholen" htmlFor="neues-passwort-2" required error={fehler ?? undefined}>
        <Input
          id="neues-passwort-2" type={zeigen ? 'text' : 'password'} autoComplete="new-password" invalid={!!fehler}
          value={wiederholung} onChange={e => onWiederholung(e.target.value)}
        />
      </Field>
      <label className="flex items-center gap-2 text-xs text-ink-muted select-none">
        <input type="checkbox" checked={zeigen} onChange={e => setZeigen(e.target.checked)} />
        Passwort anzeigen
      </label>
    </>
  )
}

function PasswortAendernFormular({ pflicht, onFertig, onAbbrechen }: {
  /** Nach einem Erstpasswort: ohne das bisherige — das wurde eben bei der Anmeldung geprüft */
  pflicht: boolean
  onFertig: () => void
  onAbbrechen?: () => void
}) {
  const [alt, setAlt]                   = useState('')
  const [neu, setNeu]                   = useState('')
  const [wiederholung, setWiederholung] = useState('')
  const [pruefung, setPruefung]         = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: authApi.passwortAendern,
    onSuccess: (data) => { nachPasswortAenderung(data.token, data.user); onFertig() },
  })

  const absenden = (e: FormEvent) => {
    e.preventDefault()
    const f = neuesPasswortFehler(neu, wiederholung)
    setPruefung(f)
    if (f) return
    mutation.mutate({ ...(pflicht ? {} : { altesPasswort: alt }), neuesPasswort: neu })
  }

  return (
    <form onSubmit={absenden} className="space-y-4" noValidate data-testid="passwort-aendern">
      {!pflicht && (
        <Field label="Bisheriges Passwort" htmlFor="altes-passwort" required>
          <Input id="altes-passwort" type="password" autoComplete="current-password" autoFocus value={alt} onChange={e => setAlt(e.target.value)} />
        </Field>
      )}
      <NeuesPasswortFelder
        neu={neu} wiederholung={wiederholung} onNeu={setNeu} onWiederholung={setWiederholung}
        fehler={pruefung} autoFocus={pflicht}
      />
      {mutation.error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {mutation.error instanceof Error ? mutation.error.message : 'Ändern fehlgeschlagen'}
        </div>
      )}
      <div className="flex gap-2 pt-2 border-t border-line">
        {onAbbrechen && <Button type="button" variant="secondary" onClick={onAbbrechen} className="flex-1">Abbrechen</Button>}
        <Button type="submit" loading={mutation.isPending} className="flex-1">Passwort speichern</Button>
      </div>
    </form>
  )
}

/** Aus der Kopfleiste: eigenes Passwort ändern */
export function PasswortAendernDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [fertig, setFertig] = useState(false)
  const schliessen = () => { setFertig(false); onClose() }
  return (
    <Modal open={open} onClose={schliessen} title="Passwort ändern" size="sm">
      {fertig ? (
        <div className="space-y-4">
          <p className="text-sm text-ink" data-testid="passwort-geaendert">
            Das Passwort ist geändert. Auf anderen Geräten musst du dich neu anmelden.
          </p>
          <Button className="w-full" onClick={schliessen}>Fertig</Button>
        </div>
      ) : (
        <PasswortAendernFormular pflicht={false} onFertig={() => setFertig(true)} onAbbrechen={schliessen} />
      )}
    </Modal>
  )
}

/**
 * Statt der Seite, solange diese Anmeldung ein Erstpasswort trägt: Der Server lässt bis dahin nichts anderes zu
 * (Fehlercode passwort_aendern), deshalb fragt hier auch keine andere Komponente etwas ab.
 */
export function PasswortPflichtSeite() {
  const auth = getAuth()
  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-panel-2">
      <div className="w-full max-w-md rounded-xl bg-panel shadow-sm border border-line p-6 space-y-4">
        <div>
          <h1 className="text-xl font-bold text-ink">Eigenes Passwort festlegen</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {auth ? <>Hallo {auth.user.name}, d</> : 'D'}u hast dich mit einem vorläufigen Passwort angemeldet. Bitte
            lege jetzt ein eigenes fest — danach geht es weiter.
          </p>
        </div>
        <PasswortAendernFormular pflicht onFertig={() => window.location.reload()} />
        <p className="text-center text-xs">
          <button
            type="button"
            className="text-brand-600 hover:underline"
            onClick={() => { clearAuth(); window.location.assign('/login') }}
          >
            Abmelden
          </button>
        </p>
      </div>
    </div>
  )
}
