/**
 * Auftragsbelege (früher „Beleg-Archiv") — Verlauf des Zweigs Angebot → Lieferschein → Rechnung.
 *
 * Drei Reiter mit je einer Liste der letzten Belege, Detailansicht und dem einheitlichen Ausgabe-Dialog zum
 * Nachdrucken/Versenden. Die Suche geht über den ganzen Bestand (auch Aufträge und Seriennummern) am Server.
 * Offene Lieferscheine lassen sich ändern, verrechnen oder stornieren; Rechnungen korrigieren, stornieren und als
 * bezahlt markieren.
 */

import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { LAGERBUCHUNG_ART_LABELS } from '@kassa/shared'
import type { AngebotStatus, BelegSucheTreffer, KundenauftragStatus, LagerbuchungArt, LiferscheinStatus, LiferscheinResponse, SammelrechnungResponse, SeriennummerTreffer } from '@kassa/shared'
import {
  ANGEBOT_STATUS_LABELS, belegsumme, formatDatumDe, einzelbetrag, einzelpreis, formatBelegnummer, formatMenge, formatRabatt, istNettobeleg,
  KUNDENAUFTRAG_STATUS_LABELS, LIEFERSCHEIN_STATUS_LABELS,
} from '@kassa/shared'
import { angebotApi, auftragsbelegSucheApi, lieferscheinApi, sammelrechnungApi } from '../lib/api'
import { getAuth, hasBerechtigung } from '../lib/auth'
import { fehlerText } from '../lib/fehler'
import { formatPreis } from '../lib/format'
import { Modal } from '../components/ui/Modal'
import { BelegAusgabe, belegLabel, type Auftragsbeleg } from '../components/BelegAusgabe'
import { useLieferscheinStorno, useVerrechnen } from '../components/LieferscheinAktionen'
import { druckeSammelrechnungAuftraege } from '../lib/rechnung'
import { RechnungsdatumDialog } from '../components/Rechnungsdatum'
import { SammelrechnungStornoDialog } from '../components/SammelrechnungStornoDialog'
import { ladeRechnungMandant } from '../lib/rechnung-mandant'
import { BelegErfassenDialog } from '../components/BelegErfassenDialog'
import { RechnungKorrigierenDialog } from '../components/RechnungKorrigierenDialog'
import { useZahlungZuruecknehmen, ZahlungDialog, zahlungenText, type ZahlbarerPosten } from '../components/ZahlungDialog'

type Reiter = 'angebote' | 'lieferscheine' | 'rechnungen'

const REITER: { key: Reiter; label: string }[] = [
  { key: 'angebote',      label: 'Angebote' },
  { key: 'lieferscheine', label: 'Lieferscheine' },
  { key: 'rechnungen',    label: 'Rechnungen' },
]

/** Aufträge haben ihre eigene Seite; hier stehen die drei übrigen Belegarten */
type Eintrag = Exclude<Auftragsbeleg, { art: 'auftrag' }>

const positionenVon = (e: Eintrag) => (e.art === 'rechnung' ? e.beleg.lieferscheine.flatMap(ls => ls.positionen) : e.beleg.positionen)
const summeCent     = (e: Eintrag) => (e.art === 'rechnung' ? e.beleg.gesamtbetragCent : belegsumme(e.beleg.positionen))

const ART_LABEL: Record<BelegSucheTreffer['art'], string> = { angebot: 'Angebot', auftrag: 'Auftrag', lieferschein: 'Lieferschein', rechnung: 'Rechnung' }

function statusText(art: BelegSucheTreffer['art'], status: string): string {
  if (art === 'angebot')      return ANGEBOT_STATUS_LABELS[status as AngebotStatus] ?? status
  if (art === 'auftrag')      return KUNDENAUFTRAG_STATUS_LABELS[status as KundenauftragStatus] ?? status
  if (art === 'lieferschein') return LIEFERSCHEIN_STATUS_LABELS[status as LiferscheinStatus] ?? status
  return status === 'storniert' ? 'Storniert' : 'Abgerechnet'
}

async function ladeEintrag(art: Eintrag['art'], id: string): Promise<Eintrag> {
  if (art === 'angebot')      return { art, beleg: await angebotApi.get(id) }
  if (art === 'lieferschein') return { art, beleg: await lieferscheinApi.get(id) }
  return { art, beleg: await sammelrechnungApi.get(id) }
}

export function BelegArchivPage() {
  const auth     = getAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [reiter, setReiter] = useState<Reiter>('rechnungen')
  const [suche,  setSuche]  = useState('')
  const [detail, setDetail] = useState<Eintrag | null>(null)
  const [ausgabe, setAusgabe] = useState<Eintrag | null>(null)

  const angebote = useQuery({
    queryKey: ['archiv-angebote'],
    queryFn:  () => angebotApi.list({}),
    enabled:  reiter === 'angebote',
  })
  const lieferscheine = useQuery({
    queryKey: ['archiv-lieferscheine'],
    queryFn:  () => lieferscheinApi.list({ limit: 200 }),
    enabled:  reiter === 'lieferscheine',
  })
  const rechnungen = useQuery({
    queryKey: ['archiv-rechnungen'],
    queryFn:  () => sammelrechnungApi.list({ limit: 200 }),
    enabled:  reiter === 'rechnungen',
  })

  const eintraege: Eintrag[] = useMemo(() => {
    if (reiter === 'angebote')      return (angebote.data      ?? []).map(a  => ({ art: 'angebot'      as const, beleg: a }))
    if (reiter === 'lieferscheine') return (lieferscheine.data ?? []).map(ls => ({ art: 'lieferschein' as const, beleg: ls }))
    return (rechnungen.data ?? []).map(sr => ({ art: 'rechnung' as const, beleg: sr }))
  }, [reiter, angebote.data, lieferscheine.data, rechnungen.data])

  const laedt = reiter === 'angebote' ? angebote.isLoading
    : reiter === 'lieferscheine' ? lieferscheine.isLoading : rechnungen.isLoading

  // Suche über den ganzen Bestand, kurz verzögert, damit nicht jeder Buchstabe eine Anfrage auslöst
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(suche.trim()), 250); return () => clearTimeout(t) }, [suche])
  const sucht      = q.length >= 2
  const belegSuche = useQuery({ queryKey: ['beleg-suche', 'belege', q], queryFn: () => auftragsbelegSucheApi.belege(q), enabled: sucht })
  const snSuche    = useQuery({ queryKey: ['beleg-suche', 'seriennummern', q], queryFn: () => auftragsbelegSucheApi.seriennummern(q), enabled: sucht })

  // Beleg öffnen: aus der Suche oder über einen Link (?art=…&id=…)
  const [ladeFehler, setLadeFehler] = useState<string | null>(null)
  const oeffne = async (art: BelegSucheTreffer['art'], id: string) => {
    if (art === 'auftrag') { navigate(`/auftraege?id=${id}`); return }
    setLadeFehler(null)
    try { setDetail(await ladeEintrag(art, id)) } catch (err) { setLadeFehler(fehlerText(err)) }
  }
  useEffect(() => {
    const art = params.get('art'), id = params.get('id')
    if (!id || (art !== 'angebot' && art !== 'lieferschein' && art !== 'rechnung')) return
    setReiter(art === 'angebot' ? 'angebote' : art === 'lieferschein' ? 'lieferscheine' : 'rechnungen')
    setParams({}, { replace: true })
    void oeffne(art, id)
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  const verrechnen = useVerrechnen(sr => { setDetail(null); setAusgabe({ art: 'rechnung', beleg: sr }) })
  const lsStorno   = useLieferscheinStorno(() => setDetail(null))
  const aktionFehler = verrechnen.error ?? lsStorno.error
  const zeige = (e: Eintrag | null) => { verrechnen.reset(); lsStorno.reset(); setDetail(e) }

  const [lsAendern, setLsAendern]   = useState<LiferscheinResponse | null>(null)
  const [korrektur, setKorrektur]   = useState<SammelrechnungResponse | null>(null)
  const [datumZiel, setDatumZiel]   = useState<SammelrechnungResponse | null>(null)
  const [zahlung,   setZahlung]     = useState<ZahlbarerPosten | null>(null)
  const darfZahlung = hasBerechtigung('kunden.verwalten')
  // Nach einer Zahlung zeigt der offene Beleg sofort den neuen Stand
  const detailNeu     = () => { if (detail) void oeffne(detail.art, detail.beleg.id) }
  const zuruecknehmen = useZahlungZuruecknehmen(detailNeu)

  const zahlungsBadge = (sr: SammelrechnungResponse) => {
    if (!sr.zahlung || sr.storniertAm) return null
    const { status, zahlungen } = sr.zahlung
    const letzte = zahlungen.at(-1)
    return status === 'bezahlt'
      ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">Bezahlt{letzte ? ` am ${formatDatumDe(letzte.datum)}` : ''}</span>
      : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{status === 'teilbezahlt' ? 'Teilbezahlt' : 'Offen'}</span>
  }
  const statusBadge = (e: Eintrag) => {
    if (e.art === 'rechnung') { const z = zahlungsBadge(e.beleg); if (z) return z }
    const status    = e.art === 'rechnung' ? (e.beleg.storniertAm ? 'storniert' : '') : e.beleg.status
    const farbe     = status === 'storniert' ? 'bg-red-100 font-semibold text-red-700'
      : e.art === 'rechnung' ? 'bg-emerald-100 text-emerald-700' : 'bg-panel-2 text-ink-muted'
    return <span className={`rounded-full px-2 py-0.5 text-xs ${farbe}`}>{statusText(e.art, status)}</span>
  }

  // Storno einer Sammelrechnung (Dialog mit Hinweis auf Stornorechnung/Mail)
  const [stornoZiel, setStornoZiel] = useState<SammelrechnungResponse | null>(null)

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div>
        <h1 className="text-lg font-black text-ink">Auftragsbelege</h1>
        <p className="text-sm text-ink-muted">
          Verlauf des Zweigs Angebot → Lieferschein → Rechnung: suchen, ansehen, nachdrucken, versenden.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-line overflow-hidden">
          {REITER.map(r => (
            <button
              key={r.key}
              type="button"
              onClick={() => { setReiter(r.key); setSuche('') }}
              className={`px-4 py-2 text-sm font-medium transition ${
                reiter === r.key && !suche.trim() ? 'bg-brand-600 text-white' : 'bg-panel text-ink hover:bg-panel-2'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <input
          value={suche}
          onChange={e => setSuche(e.target.value)}
          aria-label="Auftragsbelege suchen"
          placeholder="Alle Belege durchsuchen: Nummer, Kunde oder Seriennummer …"
          className="flex-1 min-w-[12rem] rounded-md border border-line-strong px-3 py-2 text-sm"
        />
        {darfZahlung && (
          <button type="button" onClick={() => navigate('/offene-posten')} className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2">
            Offene Rechnungen
          </button>
        )}
      </div>

      {ladeFehler && <p className="text-sm text-red-600" role="alert">{ladeFehler}</p>}

      {sucht && (
        <Suchergebnis
          belege={belegSuche.data ?? []}
          seriennummern={snSuche.data ?? []}
          laedt={belegSuche.isLoading || snSuche.isLoading}
          fehler={belegSuche.error ?? snSuche.error}
          oeffne={(art, id) => void oeffne(art, id)}
        />
      )}
      {!sucht && <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-sm">
          <thead className="bg-panel-2 border-b border-line">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-semibold text-ink-muted uppercase">Nr.</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-ink-muted uppercase">Datum</th>
              <th className="px-4 py-2 text-left text-xs font-semibold text-ink-muted uppercase">Kunde</th>
              <th className="px-4 py-2 text-right text-xs font-semibold text-ink-muted uppercase">Betrag</th>
              <th className="px-4 py-2 text-center text-xs font-semibold text-ink-muted uppercase">Status</th>
              <th className="px-4 py-2 w-28" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {laedt && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-ink-subtle">Wird geladen…</td></tr>
            )}
            {!laedt && eintraege.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-ink-subtle">
                Noch keine Einträge.
              </td></tr>
            )}
            {eintraege.map(e => {
              const kunde = e.beleg.kunde?.bezeichnung
              return (
                <tr key={e.beleg.id} className="hover:bg-panel-2 cursor-pointer" onClick={() => zeige(e)}>
                  <td className="px-4 py-2 font-mono font-medium text-ink">{belegLabel(e)}</td>
                  <td className="px-4 py-2 text-ink-muted">{new Date(e.beleg.datum).toLocaleDateString('de-AT')}</td>
                  <td className="px-4 py-2 text-ink">{kunde ?? <span className="text-ink-subtle">–</span>}</td>
                  <td className="px-4 py-2 text-right font-mono">{formatPreis(summeCent(e))}</td>
                  <td className="px-4 py-2 text-center">{statusBadge(e)}</td>
                  <td className="px-4 py-2 text-right" onClick={ev => ev.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setAusgabe(e)}
                      className="text-xs text-brand-600 hover:underline"
                    >
                      🖨 Ausgabe …
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>}

      {/* Detail: Positionen des gewählten Belegs */}
      <Modal
        open={detail !== null && !lsAendern && !korrektur && !zahlung && !datumZiel}
        onClose={() => zeige(null)}
        title={detail ? `${ART_LABEL[detail.art]} ${belegLabel(detail)}` : ''}
        size="lg"
      >
        {detail && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-ink-muted">
                {detail.beleg.kunde && <strong className="mr-2 text-ink">{detail.beleg.kunde.bezeichnung}</strong>}
                {detail.art === 'rechnung' ? new Date(detail.beleg.datum).toLocaleDateString('de-AT') : new Date(detail.beleg.datum).toLocaleString('de-AT')} {statusBadge(detail)}
              </span>
              <span className="font-bold text-ink">{formatPreis(summeCent(detail))}</span>
            </div>
            <table className="w-full text-sm">
              <thead className="border-b border-line">
                <tr>
                  <th className="py-1.5 text-left text-xs font-semibold text-ink-muted uppercase">Position</th>
                  <th className="py-1.5 text-right text-xs font-semibold text-ink-muted uppercase">Menge</th>
                  <th className="py-1.5 text-right text-xs font-semibold text-ink-muted uppercase">Einzel{nettoText(detail)}</th>
                  <th className="py-1.5 text-right text-xs font-semibold text-ink-muted uppercase">Gesamt{nettoText(detail)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {positionenVon(detail).map((p, idx) => (
                  <tr key={idx}>
                    <td className="py-1.5 text-ink">
                      {p.bezeichnung}
                      {p.zusatz && <span className="block whitespace-pre-line text-xs text-ink-subtle">{p.zusatz}</span>}
                      {p.seriennummern && p.seriennummern.length > 0 && (
                        <span className="block text-xs text-ink-subtle font-mono">
                          SN: {p.seriennummern.join(', ')}
                        </span>
                      )}
                      {p.ohneSeriennummer && <span className="block text-xs text-amber-700">{p.ohneSeriennummer} Stück ohne Seriennummer</span>}
                    </td>
                    <td className="py-1.5 text-right font-mono">{formatMenge(p.menge)}{p.einheit ? ` ${p.einheit}` : ''}</td>
                    <td className="py-1.5 text-right font-mono">
                      {formatPreis(einzelpreis(p))}
                      {p.rabattProzent ? <span className="block text-xs text-ink-subtle">− {formatRabatt(p.rabattProzent)}</span> : null}
                    </td>
                    <td className="py-1.5 text-right font-mono font-semibold">
                      {formatPreis(einzelbetrag(p))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {detail.art === 'rechnung' && detail.beleg.lieferscheine.length > 0 && (
              <p className="text-xs text-ink-subtle">
                Enthält {detail.beleg.lieferscheine.length} Lieferschein
                {detail.beleg.lieferscheine.length === 1 ? '' : 'e'}:{' '}
                {detail.beleg.lieferscheine.map(ls => formatBelegnummer('lieferschein', ls.nummer)).join(', ')}
              </p>
            )}
            {detail.art === 'rechnung' && <Datumsverlauf sr={detail.beleg} />}
            {detail.art === 'rechnung' && detail.beleg.storniertAm && (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                Storniert am {new Date(detail.beleg.storniertAm).toLocaleDateString('de-AT')}
                {detail.beleg.stornoGrund ? ` — ${detail.beleg.stornoGrund}` : ''}. {detail.beleg.lieferscheine.every(l => l.status === 'storniert') ? 'Die Lieferscheine sind mitstorniert.' : 'Die Lieferscheine wurden dabei wieder geöffnet.'}
              </p>
            )}
            {detail.art === 'rechnung' && detail.beleg.zahlung && !detail.beleg.storniertAm && (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-panel-2 px-3 py-2 text-sm" data-testid="rechnung-zahlung">
                <span className="text-ink">
                  {detail.beleg.zahlung.zahlungen.length > 0 && <>Zahlungseingang: <strong>{zahlungenText(detail.beleg.zahlung.zahlungen)}</strong></>}
                  {detail.beleg.zahlung.zahlungen.length === 0 && (detail.beleg.zahlung.status === 'offen' ? 'Noch nicht bezahlt' : 'Zahlung ohne Datum erfasst')}
                  {detail.beleg.zahlung.status === 'teilbezahlt' && <> · noch offen {formatPreis(detail.beleg.zahlung.restCent)}</>}
                </span>
                {darfZahlung && detail.beleg.zahlung.status !== 'offen' && (
                  <button type="button" disabled={zuruecknehmen.isPending} onClick={() => zuruecknehmen.mutate(detail.beleg.zahlung!.postenId)}
                          className="ml-auto text-xs text-ink-muted hover:underline">Zahlung zurücknehmen</button>
                )}
                {darfZahlung && detail.beleg.zahlung.status !== 'bezahlt' && (
                  <button type="button" className="ml-auto rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700"
                          onClick={() => setZahlung({
                            id: detail.beleg.zahlung!.postenId, titel: `Rechnung ${belegLabel(detail)}`,
                            bezahltCent: detail.beleg.gesamtbetragCent - detail.beleg.zahlung!.restCent, restCent: detail.beleg.zahlung!.restCent,
                          })}>✓ Bezahlt …</button>
                )}
              </div>
            )}
            {aktionFehler && <p className="text-sm text-red-600" role="alert">{fehlerText(aktionFehler)}</p>}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              {detail.art === 'lieferschein' && detail.beleg.status === 'offen' && (
                <>
                  <div className="mr-auto">{verrechnen.feld}</div>
                  {/* Wartungslieferscheine gehören zum Vertrag und lassen sich nicht einzeln stornieren */}
                  {!detail.beleg.wartungsvertragId && <button
                    type="button"
                    disabled={lsStorno.isPending || verrechnen.isPending}
                    onClick={() => lsStorno.mutate(detail.beleg)}
                    className="rounded-lg border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                  >
                    Lieferschein stornieren
                  </button>}
                  <button type="button" onClick={() => setLsAendern(detail.beleg)}
                          className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2">✎ Bearbeiten</button>
                  <button
                    type="button"
                    disabled={lsStorno.isPending || verrechnen.isPending || verrechnen.gesperrt}
                    onClick={() => verrechnen.mutate([detail.beleg.id])}
                    className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                  >
                    {verrechnen.isPending ? 'Wird erstellt…' : 'Rechnung erstellen'}
                  </button>
                </>
              )}
              {detail.art === 'rechnung' && !detail.beleg.storniertAm && (
                <>
                  <button
                    type="button"
                    onClick={() => setStornoZiel(detail.beleg)}
                    className="rounded-lg border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
                  >
                    Rechnung stornieren
                  </button>
                  <button type="button" onClick={() => setDatumZiel(detail.beleg)}
                          className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2">Datum ändern</button>
                  {/* Mit Zahlung erst zurücknehmen, sonst passte der Betrag nicht mehr zum Geld */}
                  {(!detail.beleg.zahlung || detail.beleg.zahlung.status === 'offen') && detail.beleg.lieferscheine.length > 0 && (
                    <button type="button" onClick={() => setKorrektur(detail.beleg)}
                            className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2">✎ Korrigieren</button>
                  )}
                </>
              )}
              {detail.art === 'rechnung' && detail.beleg.storniertAm && auth && (
                <button
                  type="button"
                  onClick={async () => druckeSammelrechnungAuftraege([{ sr: detail.beleg, storno: true, exemplar: 'Stornorechnung' }], await ladeRechnungMandant(auth.mandant))}
                  className="rounded-lg border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
                >
                  Stornorechnung drucken
                </button>
              )}
              <button
                type="button"
                onClick={() => { setAusgabe(detail); setDetail(null) }}
                className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2"
              >
                🖨 Ausgabe …
              </button>
            </div>
          </div>
        )}
      </Modal>

      <SammelrechnungStornoDialog rechnung={stornoZiel} onClose={() => setStornoZiel(null)} onFertig={() => setDetail(null)} />

      <BelegErfassenDialog art={lsAendern ? 'lieferschein' : null} {...(lsAendern ? { lieferschein: lsAendern } : {})}
                           onClose={() => setLsAendern(null)} onFertig={e => { if (e.art === 'lieferschein') setDetail(e) }} />
      <RechnungKorrigierenDialog rechnung={korrektur} onClose={() => setKorrektur(null)}
                                 onFertig={neu => { setDetail(null); setAusgabe({ art: 'rechnung', beleg: neu }) }} />
      <ZahlungDialog posten={zahlung} onClose={() => setZahlung(null)} onFertig={detailNeu} />
      {datumZiel && <RechnungsdatumDialog rechnung={datumZiel} onClose={() => setDatumZiel(null)} onFertig={sr => setDetail({ art: 'rechnung', beleg: sr })} />}
      {verrechnen.dialog}

      {/* Einheitlicher Ausgabe-Dialog (nachdrucken / versenden) */}
      <BelegAusgabe eintrag={ausgabe} onClose={() => setAusgabe(null)} />
    </div>
  )
}

/** Weicht das Rechnungsdatum vom Tag der Erstellung ab oder wurde es geändert, steht das hier */
function Datumsverlauf({ sr }: { sr: SammelrechnungResponse }) {
  const erstellt  = new Date(sr.createdAt).toLocaleDateString('de-AT')
  const geaendert = sr.datumAenderungen ?? []
  if (geaendert.length === 0 && erstellt === new Date(sr.datum).toLocaleDateString('de-AT')) return null
  return (
    <div className="text-xs text-ink-subtle" data-testid="rechnung-datumsverlauf">
      <p>Erstellt am {erstellt}</p>
      {geaendert.map(a => (
        <p key={a.am}>Datum geändert von {formatDatumDe(a.alt)} auf {formatDatumDe(a.neu)}, {new Date(a.am).toLocaleString('de-AT')}, {a.von}</p>
      ))}
    </div>
  )
}

const nettoText = (e: Eintrag) => (istNettobeleg(positionenVon(e)) ? ' netto' : '')

function Suchergebnis({ belege, seriennummern, laedt, fehler, oeffne }: {
  belege:        BelegSucheTreffer[]
  seriennummern: SeriennummerTreffer[]
  laedt:         boolean
  fehler:        unknown
  oeffne:        (art: BelegSucheTreffer['art'], id: string) => void
}) {
  if (fehler) return <p className="text-sm text-red-600" role="alert">{fehlerText(fehler)}</p>
  if (belege.length === 0 && seriennummern.length === 0) {
    return <p className="rounded-xl border border-line px-4 py-8 text-center text-sm text-ink-subtle">{laedt ? 'Wird gesucht…' : 'Nichts gefunden.'}</p>
  }
  const datum = (iso: string) => new Date(iso).toLocaleDateString('de-AT')
  const link  = 'font-mono text-brand-600 hover:underline'
  return (
    <div className="space-y-4">
      {seriennummern.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line" data-testid="treffer-seriennummern">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-panel-2 text-left text-xs uppercase text-ink-muted">
              <tr><th className="px-4 py-2">Seriennummer</th><th className="px-4 py-2">Artikel</th><th className="px-4 py-2">Gekauft bei</th><th className="px-4 py-2">Kunde</th><th className="px-4 py-2">Geliefert</th><th className="px-4 py-2">Belege</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {seriennummern.map(s => (
                <tr key={s.id}>
                  <td className="px-4 py-2 font-mono font-medium text-ink">{s.seriennummer}</td>
                  <td className="px-4 py-2 text-ink">{s.artikel}</td>
                  <td className="px-4 py-2 text-ink">{s.wareneingang
                    ? <>{s.wareneingang.lieferant}<span className="block text-xs text-ink-muted">{formatDatumDe(s.wareneingang.datum)} · {s.wareneingang.rechnungsnummer ? `Rechnung ${s.wareneingang.rechnungsnummer}` : s.wareneingang.nummer}</span></>
                    : '–'}</td>
                  <td className="px-4 py-2 text-ink">{s.kunde ?? '–'}</td>
                  <td className="px-4 py-2 text-ink-muted">{s.status === 'verfuegbar' ? 'im Lager' : s.ausgebucht ? `${LAGERBUCHUNG_ART_LABELS[s.ausgebucht.art as LagerbuchungArt]} ${formatDatumDe(s.ausgebucht.datum)}` : s.verkauftAm ? datum(s.verkauftAm) : '–'}</td>
                  <td className="space-x-3 px-4 py-2">
                    {s.lieferschein && <button type="button" className={link} onClick={() => oeffne('lieferschein', s.lieferschein!.id)}>{formatBelegnummer('lieferschein', s.lieferschein.nummer)}</button>}
                    {s.rechnung && <button type="button" className={link} onClick={() => oeffne('rechnung', s.rechnung!.id)}>{formatBelegnummer('rechnung', s.rechnung.nummer)}</button>}
                    {s.belegNummer !== undefined && <span className="text-ink-muted">Kassenbeleg {s.belegNummer}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {belege.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line" data-testid="treffer-belege">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-panel-2 text-left text-xs uppercase text-ink-muted">
              <tr><th className="px-4 py-2">Nr.</th><th className="px-4 py-2">Art</th><th className="px-4 py-2">Datum</th><th className="px-4 py-2">Kunde</th><th className="px-4 py-2 text-right">Betrag</th><th className="px-4 py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {belege.map(b => (
                <tr key={`${b.art}-${b.id}`} className="cursor-pointer hover:bg-panel-2" onClick={() => oeffne(b.art, b.id)}>
                  <td className="px-4 py-2 font-mono font-medium text-ink">{formatBelegnummer(b.art, b.nummer)}</td>
                  <td className="px-4 py-2 text-ink-muted">{ART_LABEL[b.art]}</td>
                  <td className="px-4 py-2 text-ink-muted">{datum(b.datum)}</td>
                  <td className="px-4 py-2 text-ink">{b.kunde ?? '–'}</td>
                  <td className="px-4 py-2 text-right font-mono">{formatPreis(b.betragCent)}</td>
                  <td className="px-4 py-2 text-ink-muted">{statusText(b.art, b.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
