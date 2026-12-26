/**
 * Detail einer Box: Zustand, Gründe, letzte Meldung (Kassen, Drucker, Sicherungen, Speicher, Zugänge) und Fehlerberichte.
 */

import { useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { BoxDetail, BoxMitToken, PortalMeldung } from '@kassa/shared'
import { api } from '../lib/sitzung'
import { GRUND_STIL } from '../lib/status'
import { useJetzt } from '../lib/jetzt'
import { datum, datumZeit, gb, laufzeit, vorZeit } from '../lib/zeit'
import { BoxUmbenennenDialog } from '../components/BetriebDialoge'
import { TokenAnzeige } from '../components/TokenAnzeige'
import { ZugaengeKarte } from '../components/Zugaenge'
import { RksvKarte } from '../components/Rksv'
import { Dialog, Fehlermeldung, Karte, Knopf, StatusPlakette } from '../components/ui'

type Dialoge = { art: 'umbenennen' } | { art: 'token'; ergebnis: BoxMitToken } | { art: 'tokenFrage' } | { art: 'deaktivierenFrage' }

function Tabelle({ kopf, children }: { kopf: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead><tr className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">{kopf.map(k => <th key={k} className="px-3 py-2 font-semibold">{k}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  )
}

const Zelle = ({ children, className = '' }: { children: ReactNode; className?: string }) => <td className={`px-3 py-2 align-top text-ink ${className}`}>{children}</td>

function Fakt({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-ink-subtle">{name}</dt>
      <dd className="mt-0.5 text-sm font-medium text-ink">{children}</dd>
    </div>
  )
}

function sicherungText(s: PortalMeldung['backups']['dbBackup'], jetzt: Date): string {
  if (s.zustand === 'fehlt') return 'noch keine vorhanden'
  return `${s.zustand === 'veraltet' ? 'veraltet' : 'in Ordnung'} — ${vorZeit(s.letzteSicherung, jetzt)}`
}

function ausserHausText(a: PortalMeldung['backups']['ausserHaus'], jetzt: Date): string {
  if (!a) return 'wird von dieser Version nicht gemeldet'
  if (a.zustand === 'aus') return 'nicht eingerichtet'
  if (a.zustand === 'fehlt') return 'noch nie gelungen'
  const teile = [`${a.zustand === 'veraltet' ? 'veraltet' : 'in Ordnung'} — ${vorZeit(a.letzteSicherung, jetzt)}`]
  teile.push(a.schluesselDabei ? 'mit Schlüsseln' : 'OHNE Schlüssel')
  if (a.pruefungFehlgeschlagen) teile.push('Prüfung fehlgeschlagen')
  else if (a.letztePruefung) teile.push(`geprüft ${vorZeit(a.letztePruefung, jetzt)}`)
  return teile.join(', ')
}

const SPEICHER_TEXT = { ok: 'in Ordnung', knapp: 'wird knapp', kritisch: 'fast voll', unbekannt: 'unbekannt' } as const

export function BoxPage() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const jetzt = useJetzt()
  const [dialog, setDialog] = useState<Dialoge | null>(null)

  const abfrage = useQuery({ queryKey: ['box', id], queryFn: () => api.boxDetail(id), refetchInterval: 30_000, enabled: id !== '' })

  const neuLaden = () => { void qc.invalidateQueries({ queryKey: ['box', id] }); void qc.invalidateQueries({ queryKey: ['uebersicht'] }) }
  const aktivSetzen = useMutation({ mutationFn: (aktiv: boolean) => api.boxAendern(id, { aktiv }), onSuccess: () => { neuLaden(); setDialog(null) } })
  const tokenErneuern = useMutation({ mutationFn: () => api.tokenErneuern(id), onSuccess: (ergebnis) => { neuLaden(); setDialog({ art: 'token', ergebnis }) } })

  if (abfrage.isLoading) return <p className="text-sm text-ink-muted">Wird geladen …</p>
  if (abfrage.isError || !abfrage.data) {
    return (
      <div className="space-y-3">
        <Link to="/" className="text-sm text-brand-600 hover:underline">‹ Übersicht</Link>
        <Fehlermeldung>{abfrage.error instanceof Error ? abfrage.error.message : 'Die Box konnte nicht geladen werden.'}</Fehlermeldung>
      </div>
    )
  }

  const d: BoxDetail = abfrage.data
  const { box, meldung } = d
  const wichtig = box.gruende

  return (
    <div className="space-y-5">
      <Link to="/" className="text-sm text-brand-600 hover:underline">‹ Übersicht</Link>

      <Karte className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-ink" data-testid="box-titel">{box.name}</h1>
              {box.aktiv ? <StatusPlakette status={box.status} /> : <span className="rounded-full bg-panel-2 px-2.5 py-0.5 text-xs font-semibold text-ink-muted">Deaktiviert</span>}
            </div>
            <p className="mt-1 text-sm text-ink-muted">{d.betriebName}</p>
            <p className="mt-1 text-xs text-ink-subtle">
              Zuletzt gemeldet: {box.zuletztGesehen ? `${vorZeit(box.zuletztGesehen, jetzt)} (${datumZeit(box.zuletztGesehen)})` : 'noch nie'}
              {box.version && <> · Version {box.version}</>} · Token endet auf …{d.tokenHinweis}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Knopf variante="sekundaer" onClick={() => setDialog({ art: 'umbenennen' })}>Umbenennen</Knopf>
            <Knopf variante="sekundaer" onClick={() => setDialog({ art: 'tokenFrage' })} data-testid="token-erneuern">Neues Token</Knopf>
            {box.aktiv
              ? <Knopf variante="sekundaer" onClick={() => setDialog({ art: 'deaktivierenFrage' })}>Deaktivieren</Knopf>
              : <Knopf onClick={() => aktivSetzen.mutate(true)} disabled={aktivSetzen.isPending}>Aktivieren</Knopf>}
          </div>
        </div>
      </Karte>

      <Karte className="p-4">
        <h2 className="mb-2 text-base font-bold text-ink">Gründe</h2>
        {wichtig.length === 0
          ? <p className="text-sm text-ink-muted" data-testid="keine-gruende">Keine Auffälligkeiten.</p>
          : (
            <ul className="space-y-1.5" data-testid="gruende">
              {wichtig.map(g => (
                <li key={g.code + g.text} className={`flex gap-2 text-sm ${GRUND_STIL[g.stufe].text}`}>
                  <span aria-label={GRUND_STIL[g.stufe].name} className="w-4 shrink-0 text-center">{GRUND_STIL[g.stufe].symbol}</span>
                  <span>{g.text}</span>
                </li>
              ))}
            </ul>
          )}
      </Karte>

      {meldung && (
        <>
          <Karte className="p-4">
            <h2 className="mb-3 text-base font-bold text-ink">Zustand der Box</h2>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Fakt name="Version">{meldung.version}</Fakt>
              <Fakt name="Läuft seit">{laufzeit(meldung.uptimeSek)}</Fakt>
              <Fakt name="Datenbank">{meldung.db.ok ? `erreichbar${meldung.db.latenzMs !== null ? ` (${Math.round(meldung.db.latenzMs)} ms)` : ''}` : 'nicht erreichbar'}</Fakt>
              <Fakt name="Datenbank-Sicherung">{sicherungText(meldung.backups.dbBackup, jetzt)}</Fakt>
              <Fakt name="DEP-Sicherung">{sicherungText(meldung.backups.depBackup, jetzt)}</Fakt>
              <Fakt name="Sicherung außer Haus"><span data-testid="ausser-haus">{ausserHausText(meldung.backups.ausserHaus, jetzt)}</span></Fakt>
              <Fakt name="Speicherplatz">
                {SPEICHER_TEXT[meldung.speicher.zustand]}
                {meldung.speicher.freiGb !== null && <span className="font-normal text-ink-muted"> — frei {gb(meldung.speicher.freiGb)} von {gb(meldung.speicher.gesamtGb)}</span>}
              </Fakt>
            </dl>
          </Karte>

          {meldung.betriebe.map(b => (
            <Karte key={b.id} className="p-4">
              <h2 className="mb-3 text-base font-bold text-ink">{b.firmenname}</h2>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-subtle">Kassen</h3>
              {b.kassen.length === 0 ? <p className="mb-3 text-sm text-ink-muted">Keine Kassen.</p> : (
                <div className="mb-4">
                  <Tabelle kopf={['Kasse', 'Status', 'Umgebung', 'Signatur', 'Zertifikat bis', 'Bons offen']}>
                    {b.kassen.map(k => (
                      <tr key={k.id}>
                        <Zelle><span className="font-medium">{k.kassenId}</span>{k.bezeichnung && <span className="text-ink-muted"> · {k.bezeichnung}</span>}</Zelle>
                        <Zelle>{k.status}</Zelle>
                        <Zelle>{k.umgebung}</Zelle>
                        <Zelle>{k.seeAusgefallenSeit ? <span className="font-semibold text-red-700 dark:text-red-400">ausgefallen seit {datumZeit(k.seeAusgefallenSeit)}</span> : `${k.seeTyp}, in Betrieb`}</Zelle>
                        <Zelle>{datum(k.seeGueltigBis)}</Zelle>
                        <Zelle className={k.offeneBonProbleme > 0 ? 'font-semibold text-amber-700 dark:text-amber-400' : ''}>{k.offeneBonProbleme}</Zelle>
                      </tr>
                    ))}
                  </Tabelle>
                </div>
              )}
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-subtle">Drucker</h3>
              {b.drucker.length === 0 ? <p className="text-sm text-ink-muted">Keine Drucker überwacht.</p> : (
                <Tabelle kopf={['Drucker', 'Art', 'Zustand', 'Geprüft']}>
                  {b.drucker.map(dr => (
                    <tr key={dr.quelle + dr.name}>
                      <Zelle className="font-medium">{dr.name}</Zelle>
                      <Zelle>{dr.quelle === 'bonier' ? 'Bonierdrucker' : 'Belegdrucker'}</Zelle>
                      <Zelle>{dr.erreichbar ? 'erreichbar' : <span className="font-semibold text-amber-700 dark:text-amber-400">nicht erreichbar{dr.fehler ? ` — ${dr.fehler}` : ''}</span>}</Zelle>
                      <Zelle>{vorZeit(dr.geprueftAm, jetzt)}</Zelle>
                    </tr>
                  ))}
                </Tabelle>
              )}
              <div className="mt-4 border-t border-line pt-4">
                <RksvKarte boxId={id} betrieb={b} />
              </div>
              <div className="mt-4 border-t border-line pt-4">
                <ZugaengeKarte boxId={id} betrieb={b} jetzt={jetzt} />
              </div>
            </Karte>
          ))}
        </>
      )}

      <Karte className="p-4">
        <h2 className="mb-2 text-base font-bold text-ink">Fehlerberichte</h2>
        {d.fehler.length === 0 ? <p className="text-sm text-ink-muted" data-testid="keine-fehler">Keine Serverfehler gemeldet.</p> : (
          <Tabelle kopf={['Fehler', 'Bereich', 'Anzahl', 'Zuerst', 'Zuletzt']}>
            {d.fehler.map(f => (
              <tr key={f.hash} data-testid="fehler-zeile">
                <Zelle><p className="font-medium">{f.name}</p><p className="text-xs text-ink-muted">{f.meldung}</p></Zelle>
                <Zelle className="font-mono text-xs">{f.route ?? '—'}</Zelle>
                <Zelle className="font-semibold">{f.anzahl}</Zelle>
                <Zelle className="text-xs">{datumZeit(f.ersterAm)}</Zelle>
                <Zelle className="text-xs">{datumZeit(f.letzterAm)}</Zelle>
              </tr>
            ))}
          </Tabelle>
        )}
        <p className="mt-2 text-xs text-ink-subtle">Gleichartige Fehler werden zusammengezählt und nach 90 Tagen ohne neues Auftreten gelöscht.</p>
      </Karte>

      {dialog?.art === 'umbenennen' && <BoxUmbenennenDialog boxId={id} name={box.name} onClose={() => setDialog(null)} />}

      {dialog?.art === 'tokenFrage' && (
        <Dialog titel="Neues Token erzeugen?" onClose={() => setDialog(null)}>
          <div className="space-y-4">
            <p className="text-sm text-ink">Das <strong>bisherige Token wird sofort ungültig</strong>. Die Box meldet sich erst wieder, wenn du das neue in ihre <code>.env</code> eingetragen und sie neu gestartet hast.</p>
            <Fehlermeldung>{tokenErneuern.isError && tokenErneuern.error instanceof Error ? tokenErneuern.error.message : null}</Fehlermeldung>
            <div className="flex justify-end gap-2">
              <Knopf variante="sekundaer" onClick={() => setDialog(null)}>Abbrechen</Knopf>
              <Knopf variante="gefahr" onClick={() => tokenErneuern.mutate()} disabled={tokenErneuern.isPending} data-testid="token-erneuern-ja">Neues Token erzeugen</Knopf>
            </div>
          </div>
        </Dialog>
      )}

      {dialog?.art === 'token' && <TokenAnzeige titel="Neues Token" boxName={dialog.ergebnis.box.name} token={dialog.ergebnis.token} onFertig={() => setDialog(null)} />}

      {dialog?.art === 'deaktivierenFrage' && (
        <Dialog titel="Box deaktivieren?" onClose={() => setDialog(null)}>
          <div className="space-y-4">
            <p className="text-sm text-ink">Das Portal nimmt dann keine Meldungen dieser Box mehr an, und sie zählt in der Übersicht nicht mehr mit. Du kannst sie jederzeit wieder aktivieren.</p>
            <Fehlermeldung>{aktivSetzen.isError && aktivSetzen.error instanceof Error ? aktivSetzen.error.message : null}</Fehlermeldung>
            <div className="flex justify-end gap-2">
              <Knopf variante="sekundaer" onClick={() => setDialog(null)}>Abbrechen</Knopf>
              <Knopf variante="gefahr" onClick={() => aktivSetzen.mutate(false)} disabled={aktivSetzen.isPending}>Deaktivieren</Knopf>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}
