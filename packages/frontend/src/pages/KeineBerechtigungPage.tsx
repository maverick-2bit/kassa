/**
 * Angemeldet, aber für nichts freigeschaltet: Beim Anlegen eines Benutzers ist keine Berechtigung vorausgewählt — wer
 * sie vergisst, schickte die Person sonst nach jeder Anmeldung wortlos auf die Anmeldeseite zurück.
 * Abmelden geht über die Kopfleiste.
 */

import { getAuth } from '../lib/auth'

export function KeineBerechtigungPage() {
  const name = getAuth()?.user.name
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div data-testid="keine-berechtigung" className="rounded-xl border border-line bg-panel p-6 text-center space-y-2">
        <h1 className="text-lg font-semibold text-ink">Noch keine Berechtigungen</h1>
        <p className="text-sm text-ink-muted">
          {name ? <>Hallo {name}, die</> : 'Die'} Anmeldung hat geklappt, aber für dieses Konto ist noch nichts
          freigeschaltet. Ein Administrator hakt die Berechtigungen unter <strong>Personal → Benutzer</strong> an.
          Danach bitte einmal ab- und wieder anmelden.
        </p>
      </div>
    </div>
  )
}
