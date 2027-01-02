/**
 * Aufträge: vom bestätigten Angebot (oder direkt erfasst) über Teillieferungen bis zur Rechnung.
 * Der Lieferstand ergibt sich aus den Lieferscheinen des Auftrags.
 */

import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { AuftragResponse, KundenauftragStatus, LiferscheinResponse, SerialZuweisung } from '@kassa/shared'
import { einzelbetrag, formatBelegnummer, formatMenge, istNettobeleg, KUNDENAUFTRAG_STATUS_LABELS } from '@kassa/shared'
import { artikelApi, auftragApi, lieferscheinApi } from '../lib/api'
import { fehlerText } from '../lib/fehler'
import { formatPreis } from '../lib/format'
import { getKasseIdentity } from '../lib/kasse'
import { leseZahl, serialPositionen } from '../lib/positionen'
import { BelegAusgabe, druckeA4, type Auftragsbeleg } from '../components/BelegAusgabe'
import { BelegErfassenDialog, type ErfassArt } from '../components/BelegErfassenDialog'
import { useBelegeNeuLaden, useLieferscheinStorno, useVerrechnen } from '../components/LieferscheinAktionen'
import { SerialAuswahlModal, type SerialPos } from '../components/SerialAuswahlModal'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Modal } from '../components/ui/Modal'

const FARBE: Record<KundenauftragStatus, string> = {
  offen:         'bg-blue-100 text-blue-800',
  teilgeliefert: 'bg-amber-100 text-amber-800',
  geliefert:     'bg-emerald-100 text-emerald-700',
  abgeschlossen: 'bg-panel-2 text-ink-muted',
  storniert:     'bg-red-100 text-red-700',
}
const Status = ({ status }: { status: KundenauftragStatus }) =>
  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${FARBE[status]}`}>{KUNDENAUFTRAG_STATUS_LABELS[status]}</span>

const OFFEN: KundenauftragStatus[] = ['offen', 'teilgeliefert']
const datum = (iso: string) => new Date(iso).toLocaleDateString('de-AT')
/** Rundungsreste von Teilmengen (0,1 + 0,2) nicht als offene Menge zeigen */
const rest = (a: AuftragResponse, i: number) => Math.max(0, Math.round((a.positionen[i]!.menge - (a.geliefert[i] ?? 0)) * 1000) / 1000)

export function AuftraegePage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [nurOffene, setNurOffene] = useState(true)
  const [suche,     setSuche]     = useState('')
  const [erfassen,  setErfassen]  = useState<ErfassArt | null>(null)
  const id = params.get('id')
  const oeffne = (neu: string | null) => setParams(neu ? { id: neu } : {}, { replace: true })

  const liste = useQuery({
    queryKey: ['auftraege', nurOffene],
    queryFn:  () => auftragApi.list(nurOffene ? { status: OFFEN } : {}),
  })
  const gefiltert = useMemo(() => {
    const q = suche.trim().toLowerCase()
    return (liste.data ?? []).filter(a => !q
      || formatBelegnummer('auftrag', a.nummer).toLowerCase().includes(q) || (a.kunde?.bezeichnung ?? '').toLowerCase().includes(q))
  }, [liste.data, suche])

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-black text-ink">Aufträge</h1>
          <p className="text-sm text-ink-muted">Bestellt, teilweise geliefert, verrechnet: der Weg vom Angebot zur Rechnung.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setErfassen('lieferschein')}>+ Direkter Lieferschein</Button>
          <Button onClick={() => setErfassen('auftrag')}>+ Neuer Auftrag</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-lg border border-line">
          {[true, false].map(offen => (
            <button key={String(offen)} type="button" onClick={() => setNurOffene(offen)} aria-pressed={nurOffene === offen}
                    className={`px-4 py-2 text-sm font-medium ${nurOffene === offen ? 'bg-brand-600 text-white' : 'bg-panel text-ink hover:bg-panel-2'}`}>
              {offen ? 'Zu liefern' : 'Alle'}
            </button>
          ))}
        </div>
        <Input placeholder="Nummer oder Kunde suchen …" value={suche} onChange={e => setSuche(e.target.value)} className="min-w-[12rem] flex-1" />
      </div>

      {liste.isError && <p className="text-sm text-red-600" role="alert">{fehlerText(liste.error)}</p>}
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-panel-2 text-xs uppercase text-ink-muted">
            <tr>
              <th className="px-4 py-2 text-left">Nr.</th><th className="px-4 py-2 text-left">Datum</th><th className="px-4 py-2 text-left">Kunde</th>
              <th className="px-4 py-2 text-right">Betrag</th><th className="px-4 py-2 text-center">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {!liste.isError && gefiltert.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-subtle">{liste.isLoading ? 'Wird geladen…' : suche ? 'Nichts gefunden.' : 'Keine Aufträge.'}</td></tr>
            )}
            {gefiltert.map(a => (
              <tr key={a.id} className="cursor-pointer hover:bg-panel-2" onClick={() => oeffne(a.id)}>
                <td className="px-4 py-2 font-mono font-medium text-ink">{formatBelegnummer('auftrag', a.nummer)}</td>
                <td className="px-4 py-2 text-ink-muted">{datum(a.datum)}</td>
                <td className="px-4 py-2 text-ink">{a.kunde?.bezeichnung ?? '–'}</td>
                <td className="px-4 py-2 text-right font-mono">{formatPreis(a.gesamtbetragCent)}</td>
                <td className="px-4 py-2 text-center"><Status status={a.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {id && <AuftragDetail key={id} id={id} onClose={() => oeffne(null)} />}
      <BelegErfassenDialog
        art={erfassen}
        onClose={() => setErfassen(null)}
        onFertig={e => (e.art === 'lieferschein' ? navigate(`/beleg-archiv?art=lieferschein&id=${e.beleg.id}`) : oeffne(e.beleg.id))}
      />
    </div>
  )
}

function AuftragDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const identity = getKasseIdentity()!
  const neuLaden = useBelegeNeuLaden()
  const abfrage  = useQuery({ queryKey: ['auftraege', 'detail', id], queryFn: () => auftragApi.get(id) })
  const artikel  = useQuery({ queryKey: ['artikel', identity.mandantId, true], queryFn: () => artikelApi.list(identity.mandantId, true) })
  const a        = abfrage.data

  const [mengen,   setMengen]   = useState<string[]>([])
  const [serial,   setSerial]   = useState<SerialPos[] | null>(null)
  const [fehler,   setFehler]   = useState<string | null>(null)
  const [aendern,  setAendern]  = useState(false)
  const [ausgabe,  setAusgabe]  = useState<Auftragsbeleg | null>(null)
  const [lsAendern, setLsAendern] = useState<LiferscheinResponse | null>(null)

  // Vorschlag: alles, was noch offen ist — neu, sobald sich der Lieferstand ändert
  const stand = a ? JSON.stringify([a.positionen.map(p => p.menge), a.geliefert]) : ''
  useEffect(() => { if (a) setMengen(a.positionen.map((_, i) => formatMenge(rest(a, i)))) }, [stand]) // eslint-disable-line react-hooks/exhaustive-deps

  const liefern = useMutation({
    mutationFn: ({ zahlen, zuweisungen }: { zahlen: number[]; zuweisungen?: SerialZuweisung[] }) => lieferscheinApi.create({
      auftragId: id,
      mengen: zahlen.map((menge, positionIndex) => ({ positionIndex, menge })),
      ...(zuweisungen ? { serialZuweisungen: zuweisungen, seriennummernErfassen: true } : {}),
    }),
    onSuccess: (ls) => { setSerial(null); neuLaden(); setAusgabe({ art: 'lieferschein', beleg: ls }) },
    onError:   (err) => setFehler(fehlerText(err)),
  })
  const aendereStatus = useMutation({
    mutationFn: (status: 'offen' | 'abgeschlossen' | 'storniert') => auftragApi.update(id, { status }),
    onSuccess:  neuLaden,
    onError:    (err) => setFehler(fehlerText(err)),
  })
  const verrechnen = useVerrechnen(sr => setAusgabe({ art: 'rechnung', beleg: sr }))
  const storno     = useLieferscheinStorno()

  const gelesen = mengen.map(leseZahl)
  const starte = () => {
    setFehler(null)
    if (!a) return
    const falsch = gelesen.findIndex((m, i) => m === null || m < 0 || m > rest(a, i))
    if (falsch >= 0) { setFehler(`Position ${falsch + 1}: höchstens ${formatMenge(rest(a, falsch))} offen`); return }
    const zahlen = gelesen as number[]
    if (zahlen.every(m => m === 0)) { setFehler('Bitte mindestens eine Liefermenge angeben'); return }
    const offen = serialPositionen(a.positionen, artikel.data ?? [], zahlen)
    if (offen.length > 0) setSerial(offen)
    else liefern.mutate({ zahlen })
  }

  const lieferbar    = a !== undefined && OFFEN.includes(a.status)
  const verrechenbar = a?.lieferscheine.filter(l => l.status === 'offen') ?? []
  const nichtsGeliefert = a?.geliefert.every(m => m === 0) ?? false
  const meldung = fehler ?? (verrechnen.error ? fehlerText(verrechnen.error) : storno.error ? fehlerText(storno.error) : null)
  const netto = a && istNettobeleg(a.positionen) ? ' netto' : ''

  return (
    <>
      <Modal open={!serial && !aendern && !ausgabe && !lsAendern} onClose={onClose} size="lg" title={a ? `Auftrag ${formatBelegnummer('auftrag', a.nummer)}` : 'Auftrag'}>
        {!a ? <p className="py-6 text-center text-sm text-ink-subtle">{abfrage.isError ? fehlerText(abfrage.error) : 'Wird geladen…'}</p> : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                <strong className="text-ink">{a.kunde?.bezeichnung}</strong>
                <span className="ml-2 text-ink-muted">{datum(a.datum)}{a.angebotNummer !== undefined ? ` · aus Angebot ${formatBelegnummer('angebot', a.angebotNummer)}` : ''}</span>
              </span>
              <Status status={a.status} />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-line text-xs uppercase text-ink-muted">
                  <tr>
                    <th className="py-1.5 text-left">Position</th><th className="py-1.5 text-right">Bestellt</th><th className="py-1.5 text-right">Geliefert</th>
                    {lieferbar && <th className="w-24 py-1.5 pl-3 text-right">Jetzt</th>}
                    <th className="py-1.5 text-right">Gesamt{netto}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {a.positionen.map((p, i) => (
                    <tr key={i}>
                      <td className="py-1.5 pr-2 text-ink">
                        {p.bezeichnung}
                        {p.zusatz && <span className="block whitespace-pre-line text-xs text-ink-subtle">{p.zusatz}</span>}
                      </td>
                      <td className="py-1.5 text-right font-mono">{formatMenge(p.menge)}{p.einheit ? ` ${p.einheit}` : ''}</td>
                      <td className="py-1.5 text-right font-mono text-ink-muted">{formatMenge(a.geliefert[i] ?? 0)}</td>
                      {lieferbar && (
                        <td className="py-1.5 pl-3">
                          <Input aria-label={`Liefermenge ${p.bezeichnung}`} inputMode="decimal" disabled={rest(a, i) === 0} value={mengen[i] ?? ''}
                                 onChange={e => { setFehler(null); setMengen(ms => ms.map((m, k) => (k === i ? e.target.value : m))) }} className="w-full text-right" />
                        </td>
                      )}
                      <td className="py-1.5 text-right font-mono">{formatPreis(einzelbetrag(p))}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-line-strong font-bold text-ink">
                    <td colSpan={lieferbar ? 4 : 3} className="pt-2">Auftragssumme{netto ? ' inkl. MwSt' : ''}</td>
                    <td className="pt-2 text-right font-mono">{formatPreis(a.gesamtbetragCent)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {a.notiz && <p className="whitespace-pre-line text-sm text-ink-muted">{a.notiz}</p>}

            {meldung && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{meldung}</p>}
            {lieferbar && (
              <div className="flex justify-end">
                <Button loading={liefern.isPending} disabled={artikel.isLoading} onClick={starte}>Lieferschein erstellen</Button>
              </div>
            )}

            {a.lieferscheine.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-ink-muted">Lieferscheine</p>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {a.lieferscheine.map(l => (
                    <li key={l.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                      <span className="font-mono font-medium text-ink">{formatBelegnummer('lieferschein', l.nummer)}</span>
                      <span className="text-ink-muted">{datum(l.datum)}</span>
                      <span className="text-xs text-ink-muted">{l.status === 'offen' ? 'noch nicht verrechnet' : l.status === 'storniert' ? 'storniert' : 'verrechnet'}</span>
                      <span className="ml-auto flex gap-3 text-xs">
                        {l.status === 'offen' && (
                          <button type="button" className="text-brand-600 hover:underline"
                                  onClick={async () => {
                                    setFehler(null)
                                    try { setLsAendern(await lieferscheinApi.get(l.id)) } catch (err) { setFehler(fehlerText(err)) }
                                  }}>✎ Bearbeiten</button>
                        )}
                        {l.status === 'offen' && (
                          <button type="button" className="text-red-600 hover:underline" disabled={storno.isPending} onClick={() => storno.mutate(l)}>Stornieren</button>
                        )}
                        <button type="button" className="text-brand-600 hover:underline"
                                onClick={async () => {
                                  try { setAusgabe({ art: 'lieferschein', beleg: await lieferscheinApi.get(l.id) }) } catch (err) { setFehler(fehlerText(err)) }
                                }}>🖨 Ausgabe …</button>
                      </span>
                    </li>
                  ))}
                </ul>
                {verrechenbar.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-3">
                    {verrechnen.feld}
                    <Button loading={verrechnen.isPending} disabled={verrechnen.gesperrt} onClick={() => verrechnen.mutate(verrechenbar.map(l => l.id))}>
                      Rechnung erstellen ({verrechenbar.length} Lieferschein{verrechenbar.length === 1 ? '' : 'e'})
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
              {a.status === 'offen' && nichtsGeliefert && (
                <>
                  <Button variant="secondary" size="sm" loading={aendereStatus.isPending}
                          onClick={() => { if (window.confirm('Auftrag stornieren? Es wird nichts geliefert.')) aendereStatus.mutate('storniert') }}>Stornieren</Button>
                  <Button variant="secondary" size="sm" onClick={() => setAendern(true)}>Ändern</Button>
                </>
              )}
              {a.status === 'teilgeliefert' && (
                <Button variant="secondary" size="sm" loading={aendereStatus.isPending}
                        onClick={() => { if (window.confirm('Auftrag abschließen? Der offene Rest wird nicht mehr geliefert.')) aendereStatus.mutate('abgeschlossen') }}>Rest entfällt</Button>
              )}
              {a.status === 'abgeschlossen' && (
                <Button variant="secondary" size="sm" loading={aendereStatus.isPending} onClick={() => aendereStatus.mutate('offen')}>Wieder öffnen</Button>
              )}
              <Button variant="secondary" size="sm" onClick={() => void druckeA4({ art: 'auftrag', beleg: a })}>Auftragsbestätigung drucken</Button>
            </div>
          </div>
        )}
      </Modal>

      {verrechnen.dialog}
      {serial && (
        <SerialAuswahlModal
          open
          erfassen
          positionen={serial}
          loading={liefern.isPending}
          title="Seriennummern für den Lieferschein"
          confirmLabel="Lieferschein erstellen"
          {...(fehler ? { fehler } : {})}
          onClose={() => { setSerial(null); setFehler(null) }}
          onConfirm={z => { setFehler(null); liefern.mutate({ zahlen: gelesen as number[], zuweisungen: z }) }}
        />
      )}
      {a && <BelegErfassenDialog art={aendern ? 'auftrag' : null} auftrag={a} onClose={() => setAendern(false)} onFertig={neuLaden} />}
      <BelegErfassenDialog art={lsAendern ? 'lieferschein' : null} {...(lsAendern ? { lieferschein: lsAendern } : {})} onClose={() => setLsAendern(null)} onFertig={neuLaden} />
      <BelegAusgabe eintrag={ausgabe} onClose={() => setAusgabe(null)} />
    </>
  )
}
