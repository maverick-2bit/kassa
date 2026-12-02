/**
 * Alarme: was gerade nicht stimmt, wer davon weiß, und ob die Benachrichtigung überhaupt ankommt.
 */

import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Alarm } from '@kassa/shared'
import { api } from '../lib/sitzung'
import { alarmStand } from '../lib/alarme'
import { GRUND_STIL } from '../lib/status'
import { useJetzt } from '../lib/jetzt'
import { Fehlermeldung, Karte, Knopf } from '../components/ui'

function Kanalzeile({ name, an, hinweis }: { name: string; an: boolean; hinweis: string }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <span aria-hidden className={`mt-0.5 font-bold ${an ? 'text-green-600' : 'text-ink-subtle'}`}>{an ? '✓' : '–'}</span>
      <span>
        <span className="font-medium text-ink">{name}</span>
        <span className="text-ink-muted"> — {an ? 'eingerichtet' : 'nicht eingerichtet'}</span>
        {!an && <span className="block text-xs text-ink-subtle">{hinweis}</span>}
      </span>
    </li>
  )
}

function AlarmZeile({ alarm, jetzt, onQuittieren, laeuft }: { alarm: Alarm; jetzt: Date; onQuittieren?: () => void; laeuft?: boolean }) {
  const stil = GRUND_STIL[alarm.stufe]
  return (
    <li data-testid="alarm" data-stufe={alarm.stufe} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className={`flex gap-2 text-sm font-semibold ${stil.text}`}>
          <span aria-label={stil.name} className="w-4 shrink-0 text-center">{stil.symbol}</span>
          <span>{alarm.text}</span>
        </p>
        <p className="mt-0.5 pl-6 text-xs text-ink-muted">
          <Link to={`/boxen/${alarm.boxId}`} className="font-medium text-brand-600 hover:underline">{alarm.boxName}</Link>
          {' · '}{alarm.betriebName}
        </p>
        <p className="mt-0.5 pl-6 text-xs text-ink-subtle" data-testid="alarm-stand">{alarmStand(alarm, jetzt)}</p>
      </div>
      {onQuittieren && alarm.quittiertAm === null && (
        <Knopf variante="sekundaer" onClick={onQuittieren} disabled={laeuft} data-testid="quittieren">Quittieren</Knopf>
      )}
    </li>
  )
}

export function AlarmePage() {
  const qc = useQueryClient()
  const jetzt = useJetzt()
  const abfrage = useQuery({ queryKey: ['alarme'], queryFn: () => api.alarme(), refetchInterval: 30_000 })
  const quittieren = useMutation({
    mutationFn: (id: string) => api.alarmQuittieren(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['alarme'] }) },
  })
  const test = useMutation({ mutationFn: () => api.alarmTestnachricht() })

  const d = abfrage.data
  const keinKanal = d ? !d.kanaele.email && !d.kanaele.push : false

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-ink">Alarme</h1>
        <p className="text-sm text-ink-muted">Probleme, die das Portal erkannt hat. Kritisches meldet sich sofort, Warnungen erst, wenn sie eine Weile bestehen.</p>
      </div>

      {abfrage.isLoading && <p className="text-sm text-ink-muted">Wird geladen …</p>}
      {abfrage.isError && <Fehlermeldung>{abfrage.error instanceof Error ? abfrage.error.message : 'Die Alarme konnten nicht geladen werden.'}</Fehlermeldung>}

      {d && (
        <>
          <Karte className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-ink">Benachrichtigung</h2>
                <ul className="mt-2 space-y-1.5" data-testid="kanaele">
                  <Kanalzeile name="E-Mail" an={d.kanaele.email} hinweis="Mailserver (SMTP_HOST, SMTP_USER, SMTP_PASS) und Empfänger (ALARM_EMAIL_AN) in der Konfiguration des Portals eintragen." />
                  <Kanalzeile name="Push (ntfy)" an={d.kanaele.push} hinweis="Server (NTFY_URL) und Thema (NTFY_TOPIC) in der Konfiguration des Portals eintragen." />
                </ul>
              </div>
              <Knopf variante="sekundaer" onClick={() => test.mutate()} disabled={keinKanal || test.isPending} data-testid="test-senden">
                {test.isPending ? 'Wird gesendet …' : 'Testnachricht senden'}
              </Knopf>
            </div>

            {keinKanal && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-300" data-testid="kein-kanal">
                Es ist noch kein Benachrichtigungsweg eingerichtet. Alarme werden erkannt und hier angezeigt, aber niemand wird benachrichtigt.
              </p>
            )}
            {test.isError && <div className="mt-3"><Fehlermeldung>{test.error instanceof Error ? test.error.message : 'Die Testnachricht konnte nicht gesendet werden.'}</Fehlermeldung></div>}
            {test.data && (
              <ul className="mt-3 space-y-1" data-testid="test-ergebnis">
                {test.data.kanaele.map(k => (
                  <li key={k.kanal} className={`text-sm ${k.ok ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>
                    {k.ok ? '✓' : '✗'} {k.kanal === 'email' ? 'E-Mail' : 'Push'}: {k.ok ? 'gesendet — bitte prüfen, ob sie ankommt' : `fehlgeschlagen — ${k.fehler ?? 'unbekannter Fehler'}`}
                  </li>
                ))}
              </ul>
            )}
          </Karte>

          <Karte>
            <h2 className="border-b border-line px-4 py-3 text-base font-bold text-ink">
              Offen <span className="ml-1 rounded-full bg-panel-2 px-2 text-xs font-bold text-ink" data-testid="offen-anzahl">{d.offen.length}</span>
            </h2>
            {d.offen.length === 0
              ? <p className="px-4 py-4 text-sm text-ink-muted" data-testid="keine-alarme">Keine offenen Alarme. Alles in Ordnung.</p>
              : (
                <ul className="divide-y divide-line">
                  {d.offen.map(a => (
                    <AlarmZeile key={a.id} alarm={a} jetzt={jetzt} laeuft={quittieren.isPending} onQuittieren={() => quittieren.mutate(a.id)} />
                  ))}
                </ul>
              )}
            {quittieren.isError && <div className="px-4 pb-3"><Fehlermeldung>{quittieren.error instanceof Error ? quittieren.error.message : 'Quittieren fehlgeschlagen.'}</Fehlermeldung></div>}
            <p className="border-t border-line px-4 py-2 text-xs text-ink-subtle">
              „Quittieren" heißt: ich kümmere mich. Kritische Alarme erinnern sonst alle 4 Stunden. Die Entwarnung kommt trotzdem, sobald das Problem weg ist.
            </p>
          </Karte>

          <Karte>
            <h2 className="border-b border-line px-4 py-3 text-base font-bold text-ink">Behoben (letzte 7 Tage)</h2>
            {d.behoben.length === 0
              ? <p className="px-4 py-4 text-sm text-ink-muted" data-testid="keine-behobenen">Noch nichts behoben.</p>
              : <ul className="divide-y divide-line opacity-80">{d.behoben.map(a => <AlarmZeile key={a.id} alarm={a} jetzt={jetzt} />)}</ul>}
          </Karte>
        </>
      )}
    </div>
  )
}
