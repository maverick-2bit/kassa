/** Wareneingänge und Eingangsrechnungen: erfassen, bezahlen, offene Rechnungen drucken, Auswertung je Lieferant */

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Wareneingang } from '@kassa/shared'
import { formatDatumDe } from '@kassa/shared'
import { wareneingangApi } from '../lib/api'
import { getAuth } from '../lib/auth'
import {
  EINGANG_STATUS_LABELS, eingangStatus, lieferantenAuswertung, lieferantenListe, offeneEingangsrechnungen, offeneListe, summeBetrag, type EingangStatus,
} from '../lib/einkauf-auswertung'
import { fehlerText } from '../lib/fehler'
import { formatPreis } from '../lib/format'
import { heuteKalendertag } from '../lib/geschaeftstag'
import { drucke } from '../lib/tabellendruck'
import { BezahltDialog, WareneingangDetail, WareneingangErfassen } from '../components/WareneingangDialoge'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'

const FARBE: Record<EingangStatus, string> = {
  storniert:       'bg-panel-2 text-ink-muted border-line',
  bezahlt:         'bg-green-100 text-green-800 border-green-200',
  'ohne-rechnung': 'bg-yellow-100 text-yellow-800 border-yellow-200',
  offen:           'bg-blue-100 text-blue-800 border-blue-200',
  ueberfaellig:    'bg-red-100 text-red-800 border-red-200',
}
const FILTER = { alle: 'Alle', offen: 'Offen', bezahlt: 'Bezahlt', 'ohne-rechnung': 'Rechnung fehlt' } as const
type Ansicht = keyof typeof FILTER | 'lieferanten'

export function EingangsrechnungenPage() {
  const heute = heuteKalendertag()
  const jahr  = heute.slice(0, 4)
  const firma = getAuth()?.mandant.firmenname ?? ''
  const [ansicht, setAnsicht] = useState<Ansicht>('alle')
  const [suche,   setSuche]   = useState('')
  const [von,     setVon]     = useState(`${jahr}-01-01`)
  const [bis,     setBis]     = useState(`${jahr}-12-31`)
  const [erfassen, setErfassen] = useState<{ vorlage?: Wareneingang } | null>(null)
  const [detail,   setDetail]   = useState<Wareneingang | null>(null)
  const [bezahlen, setBezahlen] = useState<Wareneingang | null>(null)

  const abfrage = useQuery({ queryKey: ['wareneingaenge'], queryFn: wareneingangApi.list })
  const alle    = useMemo(() => abfrage.data ?? [], [abfrage.data])
  const offen   = offeneEingangsrechnungen(alle, heute)
  const spaet   = offen.filter(w => eingangStatus(w, heute) === 'ueberfaellig')

  const q = suche.trim().toLowerCase()
  const liste = (ansicht === 'offen' ? offen : alle.filter(w => ansicht === 'alle' || eingangStatus(w, heute) === ansicht)).filter(w => !q ||
    [w.lieferantName, w.nummer, w.rechnungsnummer ?? '', w.notiz ?? '', ...w.positionen.flatMap(p => [p.bezeichnung, ...p.seriennummern])]
      .some(t => t.toLowerCase().includes(q)))
  const lieferanten = lieferantenAuswertung(alle, von, bis, heute).filter(z => !q || z.name.toLowerCase().includes(q))
  const zeitraum    = `${von ? formatDatumDe(von) : 'Beginn'} bis ${bis ? formatDatumDe(bis) : 'heute'}`

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Eingangsrechnungen</h1>
          <p className="mt-0.5 text-sm text-ink-muted">Lieferungen einbuchen und die Rechnungen deiner Lieferanten im Blick behalten.</p>
        </div>
        <Button onClick={() => setErfassen({})}>+ Wareneingang erfassen</Button>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="rounded-xl border border-line bg-panel p-4">
          <p className="text-2xl font-bold text-ink" data-testid="eingang-offen-summe">{formatPreis(summeBetrag(offen))}</p>
          <p className="mt-0.5 text-xs text-ink-muted">Offen ({offen.length})</p>
        </div>
        <div className="rounded-xl border border-line bg-panel p-4">
          <p className={`text-2xl font-bold ${spaet.length ? 'text-red-700' : 'text-ink'}`}>{formatPreis(summeBetrag(spaet))}</p>
          <p className="mt-0.5 text-xs text-ink-muted">Davon überfällig ({spaet.length})</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap overflow-hidden rounded-lg border border-line">
          {([...Object.entries(FILTER), ['lieferanten', 'Je Lieferant']] as [Ansicht, string][]).map(([k, text]) => (
            <button key={k} type="button" onClick={() => setAnsicht(k)}
                    className={`border-r border-line px-3 py-1.5 text-xs font-medium last:border-0 ${ansicht === k ? 'bg-brand-600 text-white' : 'bg-panel text-ink-muted hover:bg-panel-2'}`}>
              {text}
            </button>
          ))}
        </div>
        <Input aria-label="Eingangsrechnungen suchen" placeholder="Lieferant, Rechnung, Artikel oder Seriennummer" value={suche} onChange={e => setSuche(e.target.value)} className="min-w-48 flex-1" />
        {ansicht === 'lieferanten'
          ? <Button variant="secondary" disabled={lieferanten.length === 0} onClick={() => drucke(lieferantenListe(lieferanten, firma, zeitraum))}>🖨 Auswertung drucken</Button>
          : <Button variant="secondary" disabled={offen.length === 0} onClick={() => drucke(offeneListe(alle, firma, heute))}>🖨 Offene drucken</Button>}
      </div>

      {abfrage.isError && <p className="text-sm text-red-600" role="alert">{fehlerText(abfrage.error)}</p>}
      {abfrage.isLoading ? <p className="text-sm text-ink-muted">Wird geladen…</p> : ansicht === 'lieferanten' ? (
        <div className="space-y-3">
          <Zeitraum von={von} bis={bis} onVon={setVon} onBis={setBis} />
          <div className="overflow-x-auto rounded-xl border border-line bg-panel" data-testid="lieferanten-auswertung">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-panel-2 text-left text-xs text-ink-muted">
                <tr><th className="px-4 py-3">Lieferant</th><th className="px-4 py-3 text-right">Eingänge</th><th className="px-4 py-3 text-right">Warenwert netto</th><th className="px-4 py-3 text-right">Rechnungen brutto</th><th className="px-4 py-3 text-right">Offen (heute)</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {lieferanten.map(z => (
                  <tr key={z.lieferantId}>
                    <td className="px-4 py-3 font-medium text-ink">{z.name}</td>
                    <td className="px-4 py-3 text-right font-mono">{z.anzahl}</td>
                    <td className="px-4 py-3 text-right font-mono">{formatPreis(z.warenwertCent)}</td>
                    <td className="px-4 py-3 text-right font-mono">{formatPreis(z.rechnungCent)}</td>
                    <td className={`px-4 py-3 text-right font-mono ${z.ueberfaelligCent > 0 ? 'font-semibold text-red-600' : ''}`}>{formatPreis(z.offenCent)}</td>
                  </tr>
                ))}
                {lieferanten.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-subtle">Keine Wareneingänge in diesem Zeitraum.</td></tr>}
              </tbody>
              {lieferanten.length > 0 && (
                <tfoot><tr className="border-t border-line font-semibold">
                  <td className="px-4 py-3">Gesamt</td><td className="px-4 py-3 text-right font-mono">{lieferanten.reduce((s, z) => s + z.anzahl, 0)}</td>
                  {(['warenwertCent', 'rechnungCent', 'offenCent'] as const).map(k => <td key={k} className="px-4 py-3 text-right font-mono">{formatPreis(lieferanten.reduce((s, z) => s + z[k], 0))}</td>)}
                </tr></tfoot>
              )}
            </table>
          </div>
        </div>
      ) : liste.length === 0 ? (
        <p className="py-16 text-center text-ink-muted">{alle.length === 0 ? 'Noch kein Wareneingang erfasst.' : 'Kein Eintrag entspricht dem Filter.'}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-panel-2 text-left text-xs text-ink-muted">
              <tr><th className="px-4 py-3">Nr.</th><th className="px-4 py-3">Erhalten</th><th className="px-4 py-3">Lieferant</th><th className="px-4 py-3">Rechnung</th><th className="px-4 py-3">Zahlbar bis</th><th className="px-4 py-3 text-right">Betrag brutto</th><th className="px-4 py-3">Status</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {liste.map(w => {
                const status = eingangStatus(w, heute)
                return (
                  <tr key={w.id}>
                    <td className="px-4 py-3"><button type="button" className="font-mono text-brand-600 hover:underline" onClick={() => setDetail(w)}>{w.nummer}</button></td>
                    <td className="px-4 py-3 text-ink-muted">{formatDatumDe(w.datum)}</td>
                    <td className="px-4 py-3 font-medium text-ink">{w.lieferantName}</td>
                    <td className="px-4 py-3 text-ink">{w.rechnungsnummer ?? '–'}</td>
                    <td className={`px-4 py-3 ${status === 'ueberfaellig' ? 'font-semibold text-red-600' : 'text-ink-muted'}`}>{w.faelligAm ? formatDatumDe(w.faelligAm) : '–'}</td>
                    <td className="px-4 py-3 text-right font-mono">{w.rechnungsbetragCent === null ? '–' : formatPreis(w.rechnungsbetragCent)}</td>
                    <td className="px-4 py-3"><span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${FARBE[status]}`}>{EINGANG_STATUS_LABELS[status]}{w.bezahltAm && status === 'bezahlt' ? ` ${formatDatumDe(w.bezahltAm)}` : ''}</span></td>
                    <td className="px-4 py-3 text-right">
                      {(status === 'offen' || status === 'ueberfaellig') && <button type="button" className="whitespace-nowrap text-xs font-medium text-brand-600 hover:underline" onClick={() => setBezahlen(w)}>Als bezahlt markieren</button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {erfassen && <WareneingangErfassen vorlage={erfassen.vorlage} onClose={() => setErfassen(null)} onFertig={() => setErfassen(null)} />}
      {detail && <WareneingangDetail eingang={detail} onClose={() => setDetail(null)} onKopieren={w => { setDetail(null); setErfassen({ vorlage: w }) }} />}
      {bezahlen && <BezahltDialog eingang={bezahlen} onClose={() => setBezahlen(null)} />}
    </div>
  )
}

export function Zeitraum({ von, bis, onVon, onBis }: { von: string; bis: string; onVon: (d: string) => void; onBis: (d: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
      <label htmlFor="zeitraum-von">Von</label><Input id="zeitraum-von" type="date" value={von} onChange={e => onVon(e.target.value)} className="w-40" />
      <label htmlFor="zeitraum-bis">bis</label><Input id="zeitraum-bis" type="date" value={bis} onChange={e => onBis(e.target.value)} className="w-40" />
    </div>
  )
}
