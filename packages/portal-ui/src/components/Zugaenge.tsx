/**
 * Zugänge eines Betriebs auf einer Box: Benutzerkonten und freigegebene Geräte (aus der letzten Meldung) und die
 * Rettungs-Aufträge „vorläufiges Passwort", „Passwort-Link per Mail" und „Geräte-Code".
 *
 * Die Box meldet das nur mit PORTAL_BENUTZER_AKTIV=true. Passwort und Code erzeugt das Portal und zeigt sie GENAU EINMAL;
 * zur Box reist vom Passwort nur der Hash. Wirksam wird beides erst, wenn die Box den Auftrag abgeholt hat.
 */

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AuftragAngelegt, AuftragAnlegen, PortalKassaBenutzer, PortalMeldung } from '@kassa/shared'
import { api } from '../lib/sitzung'
import { datumZeit, vorZeit } from '../lib/zeit'
import { Dialog, Fehlermeldung, Feld, Knopf } from './ui'

type Betrieb = PortalMeldung['betriebe'][number]

type Frage =
  | { art: 'passwort'; konto: PortalKassaBenutzer }
  | { art: 'link'; konto: PortalKassaBenutzer }
  | { art: 'code' }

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

const Plakette = ({ children, farbe }: { children: ReactNode; farbe: 'amber' | 'grau' | 'lila' }) => {
  const stil = {
    amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
    grau:  'bg-panel-2 text-ink-muted',
    lila:  'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300',
  }[farbe]
  return <span className={`ml-1.5 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${stil}`}>{children}</span>
}

const ROLLE = { admin: 'Administrator', kellner: 'Mitarbeiter' } as Record<string, string>

export function ZugaengeKarte({ boxId, betrieb, jetzt }: { boxId: string; betrieb: Betrieb; jetzt: Date }) {
  const qc = useQueryClient()
  const [frage, setFrage] = useState<Frage | null>(null)
  const [ergebnis, setErgebnis] = useState<AuftragAngelegt | null>(null)

  const anlegen = useMutation({
    mutationFn: (eingabe: AuftragAnlegen) => api.auftragAnlegen(eingabe),
    onSuccess: (a) => { setFrage(null); setErgebnis(a); void qc.invalidateQueries({ queryKey: ['auftraege'] }) },
  })
  const fragen = (f: Frage) => { anlegen.reset(); setFrage(f) }

  if (!betrieb.benutzer) {
    return (
      <p className="text-sm text-ink-muted" data-testid="zugaenge-aus">
        Die Box meldet keine Benutzer. Dafür auf der Box <code>PORTAL_BENUTZER_AKTIV=true</code> setzen (und für die Knöpfe
        auch <code>PORTAL_AUFTRAEGE_AKTIV=true</code>).
      </p>
    )
  }

  return (
    <div className="space-y-4" data-testid="zugaenge">
      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-subtle">Benutzer</h3>
        {betrieb.benutzer.length === 0 ? <p className="text-sm text-ink-muted">Keine Benutzer.</p> : (
          <Tabelle kopf={['Name', 'E-Mail', 'Rolle', 'Letzte Anmeldung', '']}>
            {betrieb.benutzer.map(u => (
              <tr key={u.id} className={u.aktiv ? '' : 'opacity-50'} data-testid="benutzer-zeile">
                <Zelle>
                  <span className="font-medium">{u.name}</span>
                  {u.betreiber && <Plakette farbe="lila">Betreiber</Plakette>}
                  {u.vorlaeufig && u.aktiv && <Plakette farbe="amber">vorläufiges Passwort</Plakette>}
                  {!u.aktiv && <Plakette farbe="grau">deaktiviert</Plakette>}
                </Zelle>
                <Zelle>{u.email ?? <span className="italic text-ink-muted">nur PIN</span>}{u.hatPin && u.email && <span className="text-xs text-ink-subtle"> · PIN</span>}</Zelle>
                <Zelle>{ROLLE[u.rolle] ?? u.rolle}</Zelle>
                <Zelle className="text-xs">{u.letzteAnmeldung ? <span title={datumZeit(u.letzteAnmeldung)}>{vorZeit(u.letzteAnmeldung, jetzt)}</span> : <span className="text-ink-subtle">seit 90 Tagen nicht</span>}</Zelle>
                <Zelle>
                  {u.aktiv && u.email && (
                    <div className="flex flex-wrap justify-end gap-2">
                      <Knopf variante="sekundaer" className="!px-2 !py-1 text-xs" onClick={() => fragen({ art: 'passwort', konto: u })} data-testid="passwort-vorlaeufig">
                        Passwort setzen
                      </Knopf>
                      <Knopf variante="sekundaer" className="!px-2 !py-1 text-xs" onClick={() => fragen({ art: 'link', konto: u })} data-testid="passwort-link">
                        Link per Mail
                      </Knopf>
                    </div>
                  )}
                </Zelle>
              </tr>
            ))}
          </Tabelle>
        )}
      </div>

      {betrieb.geraeteFreigabe && (
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Freigegebene Geräte</h3>
            <Knopf variante="sekundaer" className="!px-2 !py-1 text-xs" onClick={() => fragen({ art: 'code' })} data-testid="geraete-code">
              Code für neues Gerät
            </Knopf>
          </div>
          {(betrieb.geraete ?? []).length === 0 ? <p className="text-sm text-ink-muted">Noch kein Gerät freigegeben.</p> : (
            <Tabelle kopf={['Gerät', 'Art', 'Freigegeben', 'Zuletzt aktiv', 'Status']}>
              {(betrieb.geraete ?? []).map(g => (
                <tr key={g.id} className={g.gesperrt ? 'opacity-50' : ''}>
                  <Zelle className="font-medium">{g.name}</Zelle>
                  <Zelle>{g.art === 'kds' ? 'Küchenbildschirm' : 'Browser / App'}</Zelle>
                  <Zelle className="text-xs">{datumZeit(g.erstelltAm)}</Zelle>
                  <Zelle className="text-xs">{g.zuletztAktiv ? vorZeit(g.zuletztAktiv, jetzt) : '—'}</Zelle>
                  <Zelle>{g.gesperrt ? 'gesperrt' : 'freigegeben'}</Zelle>
                </tr>
              ))}
            </Tabelle>
          )}
        </div>
      )}

      {frage && (
        <FrageDialog
          frage={frage}
          laeuft={anlegen.isPending}
          fehler={anlegen.error instanceof Error ? anlegen.error.message : null}
          onAbbrechen={() => setFrage(null)}
          onJa={({ name, passwort, pflicht }) => {
            const basis = { boxId, mandantId: betrieb.id }
            if (frage.art === 'passwort') {
              anlegen.mutate({ ...basis, art: 'passwort-vorlaeufig', userId: frage.konto.id, pflicht, ...(passwort ? { passwort } : {}) })
            }
            else if (frage.art === 'link') anlegen.mutate({ ...basis, art: 'passwort-link', userId: frage.konto.id })
            else anlegen.mutate({ ...basis, art: 'geraete-code', name })
          }}
        />
      )}

      {ergebnis && <ErgebnisDialog auftrag={ergebnis} onFertig={() => setErgebnis(null)} />}
    </div>
  )
}

function FrageDialog({ frage, laeuft, fehler, onAbbrechen, onJa }: {
  frage: Frage; laeuft: boolean; fehler: string | null; onAbbrechen: () => void
  onJa: (w: { name: string; passwort: string; pflicht: boolean }) => void
}) {
  const [name, setName] = useState('Vom Serviceportal freigegeben')
  const [selbst, setSelbst] = useState(false)
  const [passwort, setPasswort] = useState('')
  const [pflicht, setPflicht] = useState(true)
  const passwortFehlt = frage.art === 'passwort' && selbst && passwort.length < 8
  const titel = frage.art === 'passwort' ? 'Passwort setzen'
    : frage.art === 'link' ? 'Link per Mail schicken?' : 'Code für ein neues Gerät'
  return (
    <Dialog titel={titel} onClose={onAbbrechen}>
      <div className="space-y-4">
        {frage.art === 'passwort' && (
          <>
            <p className="text-sm text-ink">
              Neues Passwort für <strong>{frage.konto.name}</strong> ({frage.konto.email}). Sobald die Kassa den Auftrag abholt, gilt das
              bisherige Passwort nicht mehr und laufende Anmeldungen enden.
            </p>
            <fieldset className="space-y-2 text-sm text-ink">
              <label className="flex items-center gap-2">
                <input type="radio" name="pw-quelle" checked={!selbst} onChange={() => setSelbst(false)} data-testid="pw-erzeugen" />
                Portal erzeugt ein Passwort und zeigt es mir einmal
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="pw-quelle" checked={selbst} onChange={() => setSelbst(true)} data-testid="pw-selbst" />
                Ich lege es selbst fest
              </label>
            </fieldset>
            {selbst && (
              <Feld id="pw-neu" label="Neues Passwort" type="text" autoComplete="off" value={passwort} maxLength={200}
                hinweis="Mindestens 8 Zeichen" onChange={e => setPasswort(e.target.value)} />
            )}
            <label className="flex items-start gap-2 text-sm text-ink">
              <input type="checkbox" className="mt-0.5" checked={pflicht} onChange={e => setPflicht(e.target.checked)} data-testid="pw-pflicht" />
              <span>Bei der nächsten Anmeldung muss die Person ein eigenes Passwort festlegen <span className="text-ink-muted">(empfohlen)</span></span>
            </label>
          </>
        )}
        {frage.art === 'link' && (
          <p className="text-sm text-ink">
            Die Kassa schickt an <strong>{frage.konto.email}</strong> einen Link, mit dem {frage.konto.name} selbst ein neues Passwort
            festlegt (30 Minuten gültig). Dafür muss die Kassa Mails verschicken können. Das bisherige Passwort gilt weiter, bis der Link
            benutzt wird.
          </p>
        )}
        {frage.art === 'code' && (
          <>
            <p className="text-sm text-ink">
              Mit dem Code gibt ein Browser oder Handy sich bei der Anmeldung frei. Er gilt 10 Minuten ab dem Moment, in dem die Kassa den
              Auftrag abholt, und nur einmal. Passwort oder PIN braucht es trotzdem.
            </p>
            <Feld id="geraet-name" label="Name des Geräts" value={name} maxLength={60} onChange={e => setName(e.target.value)} />
          </>
        )}
        <Fehlermeldung>{fehler}</Fehlermeldung>
        <div className="flex justify-end gap-2">
          <Knopf variante="sekundaer" onClick={onAbbrechen}>Abbrechen</Knopf>
          <Knopf onClick={() => onJa({ name: name.trim(), passwort: selbst ? passwort : '', pflicht })}
            disabled={laeuft || passwortFehlt || (frage.art === 'code' && name.trim() === '')} data-testid="zugang-ja">
            {frage.art === 'passwort' ? 'Passwort setzen' : frage.art === 'link' ? 'Link schicken' : 'Code erzeugen'}
          </Knopf>
        </div>
      </div>
    </Dialog>
  )
}

const STATUS_TEXT: Record<string, string> = {
  offen:          'Wartet, bis die Kassa den Auftrag abholt (meist innerhalb einer halben Minute, bei älteren Kassen bis zu 2 Minuten) …',
  abgeholt:       'Die Kassa hat den Auftrag abgeholt …',
  angewendet:     'Erledigt',
  fehlgeschlagen: 'Fehlgeschlagen',
  abgelehnt:      'Von der Kassa abgelehnt',
  abgelaufen:     'Abgelaufen — die Kassa hat den Auftrag nicht rechtzeitig abgeholt',
}

function ErgebnisDialog({ auftrag, onFertig }: { auftrag: AuftragAngelegt; onFertig: () => void }) {
  const [kopiert, setKopiert] = useState(false)
  const geheim = auftrag.einmalig?.passwort ?? auftrag.einmalig?.code ?? null
  const istCode = !auftrag.einmalig?.passwort && !!auftrag.einmalig?.code
  const stand = useQuery({
    queryKey: ['auftraege'],
    queryFn:  api.auftraege,
    refetchInterval: (q) => {
      const a = q.state.data?.auftraege.find(x => x.id === auftrag.id)
      return a && (a.status === 'offen' || a.status === 'abgeholt') ? 5_000 : false
    },
  })
  const aktuell = stand.data?.auftraege.find(x => x.id === auftrag.id) ?? auftrag
  const fertig = !(aktuell.status === 'offen' || aktuell.status === 'abgeholt')
  // Ein Geräte-Code gilt erst, wenn die Kassa ihn übernommen hat — vorher eingegeben, lehnt sie ihn als unbekannt ab.
  // Darum erscheint er erst dann (das Portal kennt ihn nur in diesem Fenster).
  const codeBereit = istCode && aktuell.status === 'angewendet'
  const schliessen = () => {
    if (istCode && !codeBereit && !fertig
      && !window.confirm('Die Kassa hat den Code noch nicht übernommen. Schließt du jetzt, siehst du ihn nicht mehr und brauchst einen neuen. Trotzdem schließen?')) return
    onFertig()
  }

  const kopieren = async () => {
    if (!geheim) return
    try { await navigator.clipboard.writeText(geheim); setKopiert(true); setTimeout(() => setKopiert(false), 2000) } catch { /* selbst markieren */ }
  }

  return (
    <Dialog titel={auftrag.titel} onClose={schliessen}>
      <div className="space-y-4" data-testid="zugang-ergebnis">
        {istCode && !codeBereit && !fertig && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-300" data-testid="zugang-code-wartet">
            Der Code erscheint hier, sobald die Kassa ihn übernommen hat — erst dann gilt er. Dieses Fenster bitte offen lassen.
          </p>
        )}
        {geheim && (!istCode || codeBereit) && (
          <div>
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-300">
              {auftrag.einmalig?.passwort
                ? 'Das Passwort wird nur jetzt angezeigt — das Portal speichert es nicht. Gib es der Person auf sicherem Weg weiter.'
                : 'Die Kassa hat den Code übernommen: Jetzt am neuen Gerät eingeben. Er gilt 10 Minuten und nur einmal.'}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 select-all rounded-md border border-line bg-panel-2 px-3 py-2 text-center font-mono text-lg tracking-wider" data-testid="zugang-geheim">
                {auftrag.einmalig?.code ? `${geheim.slice(0, 3)} ${geheim.slice(3)}` : geheim}
              </code>
              <Knopf variante="sekundaer" onClick={() => void kopieren()}>{kopiert ? 'Kopiert ✓' : 'Kopieren'}</Knopf>
            </div>
          </div>
        )}
        <div className="rounded-lg border border-line px-3 py-2 text-sm" data-testid="zugang-status">
          <p className={`font-medium ${aktuell.status === 'angewendet' ? 'text-green-700 dark:text-green-400' : fertig ? 'text-red-700 dark:text-red-400' : 'text-ink'}`}>
            {STATUS_TEXT[aktuell.status] ?? aktuell.status}
          </p>
          {aktuell.zusammenfassung && <p className="mt-1 text-ink-muted">{aktuell.zusammenfassung}</p>}
        </div>
        <div className="flex justify-end">
          <Knopf onClick={schliessen}>Fertig</Knopf>
        </div>
      </div>
    </Dialog>
  )
}
