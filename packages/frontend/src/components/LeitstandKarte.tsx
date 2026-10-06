import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { LeitstandStatus, LeitstandTestErgebnis } from '@kassa/shared'
import { systemApi } from '../lib/api'
import { getAuth } from '../lib/auth'
import { Button } from './ui/Button'

/**
 * Einstellungen → System → Leitstand (nur Admin).
 *
 * Zeigt, ob diese Kasse ihren technischen Zustand regelmäßig an den Leitstand (die zentrale
 * Übersicht des Betreibers) meldet, wann die letzte Meldung ankam und ob es dabei einen Fehler
 * gab — und sendet auf Wunsch sofort eine Testmeldung. Eingerichtet wird per Installer
 * (leitstand.json, siehe ops/DEPLOYMENT.md), nicht hier. Das Token wird nirgends angezeigt;
 * von der Adresse erscheint nur der Hostname.
 */

const RELATIV = new Intl.RelativeTimeFormat('de-AT', { numeric: 'auto' })

/**
 * „vor 5 Minuten" / „in 45 Sekunden" / „gerade eben" aus einem ISO-Zeitpunkt (leer, wenn nicht lesbar).
 * `jetzt` ist ein Parameter, damit sich die Darstellung ohne Uhr testen lässt.
 */
export function relativeZeit(iso: string | null | undefined, jetzt: number = Date.now()): string {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  const diff = Math.round((t - jetzt) / 1000)
  const betrag = Math.abs(diff)
  if (betrag < 10) return diff > 0 ? 'gleich' : 'gerade eben'
  if (betrag < 60)    return RELATIV.format(diff, 'second')
  if (betrag < 3600)  return RELATIV.format(Math.round(diff / 60), 'minute')
  if (betrag < 86400) return RELATIV.format(Math.round(diff / 3600), 'hour')
  return RELATIV.format(Math.round(diff / 86400), 'day')
}

/**
 * Wie `relativeZeit`, aber für etwas, das schon geschehen ist („letzte Meldung"): nie in der
 * Zukunftsform. Die Uhr dieses Geräts kann hinter der der Kasse zurückliegen (oder die Anzeige ein
 * paar Sekunden hinter der Abfrage) — dann stünde dort „gleich" für eine Meldung, die längst da ist.
 */
export function vergangeneZeit(iso: string | null | undefined, jetzt: number = Date.now()): string {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  return relativeZeit(iso, Math.max(jetzt, t))
}

/** '06.10.2026, 14:05' aus einem ISO-Zeitpunkt (Wiener Zeit; leer, wenn nicht lesbar) */
export function datumUhrzeit(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna' })
}

interface AnzeigeProps {
  status:       LeitstandStatus | undefined
  laedt:        boolean
  fehler:       boolean
  /** Bezugszeit für „vor 5 Minuten" */
  jetzt:        number
  /** Ergebnis der letzten Testmeldung (nur in dieser Ansicht, nicht gespeichert) */
  testErgebnis?: LeitstandTestErgebnis | null | undefined
  /** Fehlermeldung, wenn die Testmeldung gar nicht erst abgeschickt werden konnte (z. B. 409, 403) */
  testFehler?:  string | null | undefined
  testLaeuft?:  boolean | undefined
  onTest?:      (() => void) | undefined
}

/** Reine Darstellung (ohne Daten holen) — getrennt, damit sie sich ohne Browser testen lässt. */
export function LeitstandAnzeige({ status, laedt, fehler, jetzt, testErgebnis, testFehler, testLaeuft, onTest }: AnzeigeProps) {
  const bereit = !laedt && !fehler && !!status
  const aktiv  = bereit && status.aktiv
  const letzte = status?.letzteErfolgreicheMeldungAm ?? null

  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-5" data-testid="leitstand-karte">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-ink">Leitstand</h2>
          <p className="mt-0.5 text-sm text-ink-muted">Meldet den technischen Zustand dieser Kasse an die zentrale Übersicht.</p>
        </div>
        {bereit && (
          <span
            data-testid="leitstand-zustand"
            className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-medium ${
              aktiv
                ? 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300'
                : 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
            }`}
          >
            {aktiv ? 'Aktiv' : 'Nicht eingerichtet'}
          </span>
        )}
      </div>

      {laedt && <p className="text-sm text-ink-subtle">Status wird geladen…</p>}

      {!laedt && fehler && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
          Der Leitstand-Status konnte nicht geladen werden.
        </div>
      )}

      {bereit && aktiv && status && (
        <>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-ink-muted">Leitstand</dt>
              <dd data-testid="leitstand-host" className="mt-0.5 break-all font-mono font-medium text-ink">{status.urlHost ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Meldeintervall</dt>
              <dd className="mt-0.5 font-medium text-ink">{status.intervallSekunden ? `alle ${status.intervallSekunden} Sekunden` : '—'}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Letzte Meldung</dt>
              <dd data-testid="leitstand-letzte" className="mt-0.5 font-medium text-ink" title={datumUhrzeit(letzte)}>
                {letzte ? vergangeneZeit(letzte, jetzt) : <span className="font-normal text-ink-subtle">noch keine</span>}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Nächste Meldung</dt>
              <dd className="mt-0.5 font-medium text-ink">
                {status.naechsterVersuchAm ? relativeZeit(status.naechsterVersuchAm, jetzt) : <span className="font-normal text-ink-subtle">—</span>}
              </dd>
            </div>
          </dl>

          {status.letzterFehler ? (
            <div data-testid="leitstand-fehler" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
              <p className="font-medium">Die letzte Meldung ist fehlgeschlagen.</p>
              <p className="mt-0.5 break-words">{status.letzterFehler}</p>
            </div>
          ) : letzte ? (
            <p data-testid="leitstand-ok" className="text-sm text-green-700 dark:text-green-300">✓ Die letzte Meldung wurde angenommen.</p>
          ) : (
            <p className="text-sm text-ink-muted">Die erste Meldung folgt in Kürze.</p>
          )}

          <div className="space-y-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" loading={testLaeuft ?? false} onClick={onTest} data-testid="leitstand-test">
                Testmeldung senden
              </Button>
              <p className="text-xs text-ink-muted">Sendet sofort eine Meldung und zeigt die Antwort des Leitstands.</p>
            </div>

            <div role="status" aria-live="polite">
              {testErgebnis && (
                <div
                  data-testid="leitstand-test-ergebnis"
                  className={`rounded-lg border p-3 text-sm ${
                    testErgebnis.ok
                      ? 'border-green-200 bg-green-50 text-green-800 dark:border-green-900/50 dark:bg-green-900/20 dark:text-green-300'
                      : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300'
                  }`}
                >
                  <p className="font-medium">
                    {testErgebnis.ok ? '✓ Testmeldung angenommen' : 'Testmeldung fehlgeschlagen'}
                    <span className="ml-2 font-normal opacity-80">
                      ({testErgebnis.status !== null ? `HTTP ${testErgebnis.status}, ` : ''}{testErgebnis.dauerMs} ms)
                    </span>
                  </p>
                  {testErgebnis.fehler && <p className="mt-0.5 break-words">{testErgebnis.fehler}</p>}
                  {testErgebnis.hinweise.length > 0 && (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                      {testErgebnis.hinweise.map((h, i) => <li key={i} className="break-words">{h}</li>)}
                    </ul>
                  )}
                </div>
              )}
              {testFehler && (
                <div data-testid="leitstand-test-fehler" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
                  {testFehler}
                </div>
              )}
            </div>

            <p className="text-xs text-ink-muted">
              Es werden nur technische Zustände gemeldet (Datenbank, Sicherungen, Drucker, Version, Zeitpunkt des letzten Belegs) —
              keine Umsätze, keine Gäste- oder Kundendaten, keine Geheimnisse.
            </p>
          </div>
        </>
      )}

      {bereit && !aktiv && (
        <div className="space-y-2 rounded-lg border border-line bg-panel-2 p-4 text-sm text-ink-muted">
          <p>Auf dieser Kasse ist die Status-Meldung an den Leitstand nicht eingerichtet.</p>
          <p>
            Einrichten: den Installer (<span className="font-medium text-ink">Kassa-Setup</span>) zusammen mit
            einer <span className="font-mono text-xs text-ink">leitstand.json</span> erneut ausführen. Die Anleitung steht
            in <span className="font-mono text-xs text-ink">ops/DEPLOYMENT.md</span>, Abschnitt „Leitstand (Status-Meldung)".
          </p>
          {status?.letzterFehler && (
            <p data-testid="leitstand-konfig-fehler" className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
              Die vorhandene Einstellung ist fehlerhaft: {status.letzterFehler}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

function LeitstandKarteAdmin() {
  const queryClient = useQueryClient()
  const [jetzt, setJetzt] = useState(() => Date.now())
  const [testFehler, setTestFehler] = useState<string | null>(null)

  const statusQ = useQuery({
    queryKey:        ['system-leitstand'],
    queryFn:         () => systemApi.leitstand(),
    refetchInterval: 15_000,
    retry:           false,
  })

  // „vor 5 Minuten" bleibt aktuell, auch zwischen zwei Abfragen
  useEffect(() => {
    const id = setInterval(() => setJetzt(Date.now()), 5_000)
    return () => clearInterval(id)
  }, [])
  // …und mit jeder neuen Abfrage zieht die Bezugszeit nach (sonst hinkt die Anzeige bis zu 5 s hinterher)
  useEffect(() => { setJetzt(Date.now()) }, [statusQ.dataUpdatedAt])

  const test = useMutation({
    mutationFn: () => systemApi.leitstandTest(),
    onMutate:   () => setTestFehler(null),
    onError:    (e) => setTestFehler(e instanceof Error ? e.message : String(e)),
    // Der Status (letzte Meldung / letzter Fehler) hat sich durch die Testmeldung geändert
    onSettled:  () => { setJetzt(Date.now()); void queryClient.invalidateQueries({ queryKey: ['system-leitstand'] }) },
  })

  return (
    <LeitstandAnzeige
      status={statusQ.data}
      laedt={statusQ.isLoading}
      fehler={statusQ.isError}
      jetzt={jetzt}
      testErgebnis={test.data}
      testFehler={testFehler}
      testLaeuft={test.isPending}
      onTest={() => test.mutate()}
    />
  )
}

/** Karte „Leitstand" — nur für Administratoren sichtbar. */
export function LeitstandKarte() {
  if (getAuth()?.user.rolle !== 'admin') return null
  return <LeitstandKarteAdmin />
}
