/**
 * Dialoge zum Anlegen und Bearbeiten von Betrieben und Boxen.
 */

import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { PORTAL_MODULE, PORTAL_MODUL_LABELS, type BetriebUebersicht, type BoxMitToken, type PortalModul } from '@kassa/shared'
import { api } from '../lib/sitzung'
import { Dialog, Feld, Fehlermeldung, Knopf } from './ui'

function fehlerText(err: unknown): string {
  return err instanceof Error ? err.message : 'Das hat nicht geklappt.'
}

export function NeuerBetriebDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [notiz, setNotiz] = useState('')

  const anlegen = useMutation({
    mutationFn: () => api.betriebAnlegen({ name, notiz: notiz.trim() === '' ? null : notiz }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['uebersicht'] }); onClose() },
  })

  return (
    <Dialog titel="Betrieb anlegen" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); anlegen.mutate() }}>
        <Feld id="betrieb-name" label="Name des Betriebs" required maxLength={200} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <Feld id="betrieb-notiz" label="Notiz (optional)" maxLength={2000} value={notiz} onChange={(e) => setNotiz(e.target.value)}
          hinweis="Nur für dich, z. B. Ansprechpartner oder Vertragsstand." />
        <Fehlermeldung>{anlegen.isError ? fehlerText(anlegen.error) : null}</Fehlermeldung>
        <div className="flex justify-end gap-2">
          <Knopf variante="sekundaer" onClick={onClose}>Abbrechen</Knopf>
          <Knopf type="submit" disabled={anlegen.isPending || name.trim() === ''} data-testid="betrieb-speichern">Anlegen</Knopf>
        </div>
      </form>
    </Dialog>
  )
}

export function BetriebBearbeitenDialog({ betrieb, onClose }: { betrieb: BetriebUebersicht; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(betrieb.name)
  const [notiz, setNotiz] = useState(betrieb.notiz ?? '')
  const [aktiv, setAktiv] = useState(betrieb.aktiv)
  const [module, setModule] = useState<Set<PortalModul>>(new Set(betrieb.module))

  const speichern = useMutation({
    mutationFn: () => api.betriebAendern(betrieb.id, {
      name, notiz: notiz.trim() === '' ? null : notiz, aktiv, module: PORTAL_MODULE.filter(m => module.has(m)),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['uebersicht'] }); onClose() },
  })

  const umschalten = (m: PortalModul) => setModule(prev => { const n = new Set(prev); if (n.has(m)) n.delete(m); else n.add(m); return n })

  return (
    <Dialog titel={`Betrieb bearbeiten: ${betrieb.name}`} onClose={onClose} breit>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); speichern.mutate() }}>
        <Feld id="betrieb-name" label="Name" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        <Feld id="betrieb-notiz" label="Notiz" maxLength={2000} value={notiz} onChange={(e) => setNotiz(e.target.value)} />

        <fieldset>
          <legend className="mb-1 text-sm font-medium text-ink">Gebuchte Module</legend>
          <p className="mb-2 text-xs text-ink-subtle">Das ist nur ein Vermerk. Die Box schaltet ihre Module weiterhin selbst — das Portal ändert dort nichts.</p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {PORTAL_MODULE.map(m => (
              <label key={m} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-ink hover:bg-panel-2">
                <input type="checkbox" checked={module.has(m)} onChange={() => umschalten(m)} data-testid={`modul-${m}`} />
                {PORTAL_MODUL_LABELS[m]}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={aktiv} onChange={(e) => setAktiv(e.target.checked)} />
          Betrieb ist aktiv <span className="text-xs text-ink-subtle">(deaktiviert: die Boxen werden nicht mehr angenommen und zählen nicht mit)</span>
        </label>

        <Fehlermeldung>{speichern.isError ? fehlerText(speichern.error) : null}</Fehlermeldung>
        <div className="flex justify-end gap-2">
          <Knopf variante="sekundaer" onClick={onClose}>Abbrechen</Knopf>
          <Knopf type="submit" disabled={speichern.isPending || name.trim() === ''} data-testid="betrieb-speichern">Speichern</Knopf>
        </div>
      </form>
    </Dialog>
  )
}

export function NeueBoxDialog({ betrieb, onClose, onAngelegt }: { betrieb: BetriebUebersicht; onClose: () => void; onAngelegt: (ergebnis: BoxMitToken) => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(betrieb.boxen.length === 0 ? 'Hauptkassa' : '')

  const anlegen = useMutation({
    mutationFn: () => api.boxAnlegen(betrieb.id, name),
    onSuccess: (ergebnis) => { void qc.invalidateQueries({ queryKey: ['uebersicht'] }); onAngelegt(ergebnis) },
  })

  return (
    <Dialog titel={`Box hinzufügen: ${betrieb.name}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); anlegen.mutate() }}>
        <Feld id="box-name" label="Name der Box" required maxLength={100} autoFocus value={name} onChange={(e) => setName(e.target.value)}
          hinweis={'Eine Box ist eine Kassa-Installation beim Kunden, z. B. „Hauptkassa“ oder „Bar“.'} />
        <Fehlermeldung>{anlegen.isError ? fehlerText(anlegen.error) : null}</Fehlermeldung>
        <p className="text-xs text-ink-subtle">Danach bekommst du das Token für die Box — es wird nur einmal angezeigt.</p>
        <div className="flex justify-end gap-2">
          <Knopf variante="sekundaer" onClick={onClose}>Abbrechen</Knopf>
          <Knopf type="submit" disabled={anlegen.isPending || name.trim() === ''} data-testid="box-speichern">Box anlegen</Knopf>
        </div>
      </form>
    </Dialog>
  )
}

export function BoxUmbenennenDialog({ boxId, name: alterName, onClose }: { boxId: string; name: string; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(alterName)
  const speichern = useMutation({
    mutationFn: () => api.boxAendern(boxId, { name }),
    onSuccess: () => { void qc.invalidateQueries(); onClose() },
  })
  return (
    <Dialog titel="Box umbenennen" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); speichern.mutate() }}>
        <Feld id="box-name" label="Name der Box" required maxLength={100} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <Fehlermeldung>{speichern.isError ? fehlerText(speichern.error) : null}</Fehlermeldung>
        <div className="flex justify-end gap-2">
          <Knopf variante="sekundaer" onClick={onClose}>Abbrechen</Knopf>
          <Knopf type="submit" disabled={speichern.isPending || name.trim() === ''}>Speichern</Knopf>
        </div>
      </form>
    </Dialog>
  )
}
