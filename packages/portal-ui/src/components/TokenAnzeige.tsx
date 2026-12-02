/**
 * Zeigt ein neues Box-Token — GENAU EINMAL. Das Portal speichert nur den Hash und kann das Token später nicht mehr
 * anzeigen; geht es verloren, hilft nur ein neues (das alte gilt dann sofort nicht mehr).
 */

import { useState } from 'react'
import { umgebungsZeilen } from '../lib/token'
import { Dialog, Knopf } from './ui'

async function kopiere(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false // z. B. ohne HTTPS: der Benutzer markiert den Text selbst
  }
}

export function TokenAnzeige({ titel, boxName, token, onFertig }: { titel: string; boxName: string; token: string; onFertig: () => void }) {
  const [kopiert, setKopiert] = useState<'token' | 'env' | null>(null)
  const umgebung = umgebungsZeilen(window.location.origin, token)

  const kopieren = async (was: 'token' | 'env') => {
    if (await kopiere(was === 'token' ? token : umgebung)) {
      setKopiert(was)
      setTimeout(() => setKopiert(null), 2000)
    }
  }

  return (
    <Dialog titel={titel} onClose={onFertig} breit>
      <div className="space-y-4" data-testid="token-anzeige">
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-300">
          Dieses Token wird <strong>nur jetzt</strong> angezeigt. Das Portal speichert nur einen Fingerabdruck davon und kann es später nicht
          noch einmal zeigen. Geht es verloren, erzeugst du ein neues — das alte gilt dann sofort nicht mehr.
        </p>

        <div>
          <p className="mb-1 text-sm font-medium text-ink">Token für „{boxName}"</p>
          <div className="flex gap-2">
            <input readOnly value={token} data-testid="token-wert" onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-lg border border-line-strong bg-panel-2 px-3 py-2 font-mono text-xs text-ink" />
            <Knopf variante="sekundaer" onClick={() => void kopieren('token')}>{kopiert === 'token' ? 'Kopiert ✓' : 'Kopieren'}</Knopf>
          </div>
        </div>

        <div>
          <p className="mb-1 text-sm font-medium text-ink">In die <code>.env</code> der Box eintragen</p>
          <pre data-testid="token-umgebung" className="overflow-x-auto rounded-lg border border-line bg-panel-2 p-3 font-mono text-xs text-ink">{umgebung}</pre>
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="text-xs text-ink-subtle">Danach die Box neu starten. Nach der ersten Meldung wechselt sie hier von „Noch keine Meldung" auf ihren Zustand.</p>
            <Knopf variante="sekundaer" onClick={() => void kopieren('env')}>{kopiert === 'env' ? 'Kopiert ✓' : 'Zeilen kopieren'}</Knopf>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <Knopf onClick={onFertig} data-testid="token-fertig">Ich habe das Token gesichert</Knopf>
        </div>
      </div>
    </Dialog>
  )
}
