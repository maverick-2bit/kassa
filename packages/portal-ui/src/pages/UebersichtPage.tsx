/**
 * Flottenübersicht: alle Betriebe mit ihren Boxen und deren Zustand auf einen Blick.
 */

import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BOX_STATUS_LABELS, PORTAL_MODUL_LABELS, type BetriebUebersicht, type BoxMitToken, type BoxStatus } from '@kassa/shared'
import { api } from '../lib/sitzung'
import { filtereBetriebe, PROBLEM_STATUS, sortiereNachDringlichkeit, type StatusFilter } from '../lib/filter'
import { STATUS_REIHENFOLGE, STATUS_STIL } from '../lib/status'
import { useJetzt } from '../lib/jetzt'
import { vorZeit } from '../lib/zeit'
import { BetriebBearbeitenDialog, NeueBoxDialog, NeuerBetriebDialog } from '../components/BetriebDialoge'
import { TokenAnzeige } from '../components/TokenAnzeige'
import { Karte, Knopf, StatusPlakette, StatusPunkt } from '../components/ui'

type Dialog =
  | { art: 'neuerBetrieb' }
  | { art: 'bearbeiten'; betrieb: BetriebUebersicht }
  | { art: 'neueBox'; betrieb: BetriebUebersicht }
  | { art: 'token'; betriebName: string; ergebnis: BoxMitToken }

export function UebersichtPage() {
  const abfrage = useQuery({ queryKey: ['uebersicht'], queryFn: () => api.uebersicht(), refetchInterval: 30_000 })
  const jetzt = useJetzt()
  const [filter, setFilter] = useState<StatusFilter>('alle')
  const [suche, setSuche] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)

  const sichtbar = useMemo(
    () => (abfrage.data ? sortiereNachDringlichkeit(filtereBetriebe(abfrage.data, { status: filter, suche })) : []),
    [abfrage.data, filter, suche],
  )

  const z = abfrage.data?.zusammenfassung
  const probleme = z ? PROBLEM_STATUS.reduce((s, st) => s + z[st], 0) : 0

  const chip = (wert: StatusFilter, text: string, anzahl: number | undefined, status?: BoxStatus) => (
    <button
      key={wert} type="button" onClick={() => setFilter(filter === wert ? 'alle' : wert)} aria-pressed={filter === wert} data-testid={`filter-${wert}`}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition ${
        filter === wert ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line bg-panel text-ink-muted hover:bg-panel-2'}`}
    >
      {status && <StatusPunkt status={status} />}
      {text}
      <span className="rounded-full bg-panel-2 px-2 text-xs font-bold text-ink">{anzahl ?? '–'}</span>
    </button>
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Übersicht</h1>
          <p className="text-sm text-ink-muted">Alle Betriebe und Boxen auf einen Blick. Aktualisiert sich alle 30 Sekunden.</p>
        </div>
        <Knopf onClick={() => setDialog({ art: 'neuerBetrieb' })} data-testid="betrieb-neu">+ Betrieb anlegen</Knopf>
      </div>

      <div className="flex flex-wrap gap-2" data-testid="filterleiste">
        {chip('alle', 'Alle', z?.boxen)}
        {chip('problem', 'Probleme', z ? probleme : undefined)}
        {STATUS_REIHENFOLGE.map(st => chip(st, BOX_STATUS_LABELS[st], z?.[st], st))}
      </div>

      <input
        type="search" value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Betrieb, Box oder Notiz suchen …" aria-label="Suchen"
        className="block w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 sm:max-w-sm"
      />

      {abfrage.isLoading && <p className="text-sm text-ink-muted">Wird geladen …</p>}
      {abfrage.isError && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800 dark:bg-red-950 dark:text-red-300">
          Die Übersicht konnte nicht geladen werden: {abfrage.error instanceof Error ? abfrage.error.message : 'unbekannter Fehler'}
        </p>
      )}

      {abfrage.data && abfrage.data.betriebe.length === 0 && (
        <Karte className="p-8 text-center">
          <p className="text-base font-semibold text-ink">Noch kein Betrieb angelegt</p>
          <p className="mt-1 text-sm text-ink-muted">Lege zuerst einen Betrieb an, dann eine Box dazu. Das Token der Box trägst du in der Kassa ein.</p>
        </Karte>
      )}
      {abfrage.data && abfrage.data.betriebe.length > 0 && sichtbar.length === 0 && (
        <p className="text-sm text-ink-muted" data-testid="keine-treffer">Nichts gefunden. Filter oder Suche zurücksetzen?</p>
      )}

      <div className="space-y-4">
        {sichtbar.map(betrieb => (
          <Karte key={betrieb.id} className={betrieb.aktiv ? '' : 'opacity-60'}>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3" data-testid="betrieb">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-ink">{betrieb.name}</h2>
                  {!betrieb.aktiv ? <span className="rounded-full bg-panel-2 px-2 py-0.5 text-xs font-semibold text-ink-muted">deaktiviert</span>
                    : betrieb.boxen.length > 0 && <StatusPlakette status={betrieb.status} />}
                </div>
                {betrieb.notiz && <p className="mt-0.5 text-sm text-ink-muted">{betrieb.notiz}</p>}
                {betrieb.module.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {betrieb.module.map(m => <span key={m} className="rounded-md bg-panel-2 px-2 py-0.5 text-xs text-ink-muted">{PORTAL_MODUL_LABELS[m]}</span>)}
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <Knopf variante="sekundaer" onClick={() => setDialog({ art: 'neueBox', betrieb })} data-testid="box-neu">+ Box</Knopf>
                <Knopf variante="sekundaer" onClick={() => setDialog({ art: 'bearbeiten', betrieb })} data-testid="betrieb-bearbeiten">Bearbeiten</Knopf>
              </div>
            </div>

            {betrieb.boxen.length === 0 ? (
              <p className="px-4 py-3 text-sm text-ink-subtle">Noch keine Box. Mit „+ Box" legst du die erste an.</p>
            ) : (
              <ul className="divide-y divide-line">
                {betrieb.boxen.map(box => (
                  <li key={box.id}>
                    <Link to={`/boxen/${box.id}`} data-testid="box-zeile"
                      className={`grid grid-cols-1 gap-x-4 gap-y-1 px-4 py-3 text-sm transition hover:bg-panel-2 sm:grid-cols-[11rem_1fr_9rem] ${box.aktiv ? '' : 'opacity-60'}`}>
                      <div className="flex items-center gap-2 font-semibold text-ink">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_STIL[box.status].punkt}`} aria-hidden />
                        <span data-testid="box-status">{box.aktiv ? BOX_STATUS_LABELS[box.status] : 'Deaktiviert'}</span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-medium text-ink">{box.name}{box.version && <span className="ml-2 text-xs font-normal text-ink-subtle">v{box.version}</span>}</p>
                        {box.gruende.filter(g => g.stufe !== 'info').slice(0, 2).map(g => (
                          <p key={g.code + g.text} className={`truncate text-xs ${g.stufe === 'kritisch' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}`}>{g.text}</p>
                        ))}
                        {box.gruende.filter(g => g.stufe !== 'info').length > 2 && (
                          <p className="text-xs text-ink-subtle">+ {box.gruende.filter(g => g.stufe !== 'info').length - 2} weitere</p>
                        )}
                      </div>
                      <p className="text-xs text-ink-muted sm:text-right">{box.status === 'neu' ? 'noch nie gemeldet' : vorZeit(box.zuletztGesehen, jetzt)}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Karte>
        ))}
      </div>

      {dialog?.art === 'neuerBetrieb' && <NeuerBetriebDialog onClose={() => setDialog(null)} />}
      {dialog?.art === 'bearbeiten' && <BetriebBearbeitenDialog betrieb={dialog.betrieb} onClose={() => setDialog(null)} />}
      {dialog?.art === 'neueBox' && (
        <NeueBoxDialog betrieb={dialog.betrieb} onClose={() => setDialog(null)}
          onAngelegt={(ergebnis) => setDialog({ art: 'token', betriebName: dialog.betrieb.name, ergebnis })} />
      )}
      {dialog?.art === 'token' && (
        <TokenAnzeige titel={`Box angelegt: ${dialog.betriebName}`} boxName={dialog.ergebnis.box.name} token={dialog.ergebnis.token} onFertig={() => setDialog(null)} />
      )}
    </div>
  )
}
