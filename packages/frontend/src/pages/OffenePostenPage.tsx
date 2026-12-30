import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { OffenerPostenResponse, OffenerPostenStatus } from '@kassa/shared'
import { formatDatumDe, OFFENER_POSTEN_STATUS_LABELS } from '@kassa/shared'
import { offenerPostenApi } from '../lib/api'
import { getAuth } from '../lib/auth'
import { formatPreis } from '../lib/format'
import { druckeOffeneRechnungen, postenBeleg, ueberfaellig } from '../lib/offene-rechnungen-druck'
import { MahnungDialog, mahnungText } from '../components/MahnungDialog'
import { Button } from '../components/ui/Button'
import { useZahlungZuruecknehmen, ZahlungDialog, zahlungenText, type ZahlbarerPosten } from '../components/ZahlungDialog'

// ---------------------------------------------------------------------------
// Status-Farben
// ---------------------------------------------------------------------------

const STATUS_FARBE: Record<OffenerPostenStatus, string> = {
  offen:       'bg-red-100 text-red-800 border-red-200',
  teilbezahlt: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  bezahlt:     'bg-green-100 text-green-800 border-green-200',
}

// ---------------------------------------------------------------------------
// Hauptseite
// ---------------------------------------------------------------------------

export function OffenePostenPage() {
  const navigate = useNavigate()
  const [statusFilter, setStatusFilter] = useState<OffenerPostenStatus | 'unbezahlt' | 'alle'>('unbezahlt')
  const [suche, setSuche]               = useState('')
  const [zahlungModal, setZahlungModal] = useState<ZahlbarerPosten | null>(null)

  const [mahnung, setMahnung]           = useState<OffenerPostenResponse | null>(null)

  const { data: liste = [], isLoading } = useQuery({
    queryKey: ['offene-posten', statusFilter],
    queryFn:  () => offenerPostenApi.list(
      statusFilter === 'alle' ? {} : { status: statusFilter },
    ),
  })

  const { data: stats } = useQuery({
    queryKey: ['offene-posten', 'statistik'],
    queryFn:  () => offenerPostenApi.statistik(),
    refetchInterval: 30_000,
  })

  const zuruecknehmen = useZahlungZuruecknehmen()
  const heute = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date())

  const angezeigt = liste.filter(op =>
    !suche ||
    op.kunde?.bezeichnung.toLowerCase().includes(suche.toLowerCase()) ||
    postenBeleg(op).toLowerCase().includes(suche.toLowerCase()) ||
    String(op.nummer).includes(suche)
  )

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">Offene Posten</h1>
        <Button variant="secondary" disabled={!angezeigt.some(op => op.restCent > 0)}
                onClick={() => druckeOffeneRechnungen(angezeigt, getAuth()?.mandant.firmenname ?? '', heute)}>
          🖨 Offene Rechnungen drucken
        </Button>
      </div>

      {/* Statistik */}
      {stats && (
        <div className="grid grid-cols-2 gap-4 mb-6">
          <div className="rounded-xl border border-red-200 bg-red-50 p-4">
            <p className="text-2xl font-bold text-red-700">{stats.anzahl}</p>
            <p className="text-xs text-ink-muted mt-0.5">Unbezahlte Posten</p>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50 p-4">
            <p className="text-2xl font-bold text-red-700">{formatPreis(stats.gesamtRestCent)}</p>
            <p className="text-xs text-ink-muted mt-0.5">Offener Gesamtbetrag</p>
          </div>
        </div>
      )}

      {/* Filter + Suche */}
      <div className="flex gap-3 mb-4">
        <div className="flex rounded-lg border border-line overflow-hidden">
          {(['unbezahlt', 'teilbezahlt', 'bezahlt', 'alle'] as const).map(s => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 text-xs font-medium border-r border-line last:border-0 transition ${
                statusFilter === s
                  ? 'bg-brand-600 text-white'
                  : 'bg-panel text-ink-muted hover:bg-panel-2'
              }`}
            >
              {s === 'alle' ? 'Alle' : s === 'unbezahlt' ? 'Unbezahlt' : OFFENER_POSTEN_STATUS_LABELS[s]}
            </button>
          ))}
        </div>
        <input
          type="text"
          placeholder="Kunde oder Rechnungsnummer suchen…"
          value={suche}
          onChange={e => setSuche(e.target.value)}
          className="flex-1 px-3 py-1.5 border border-line rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>

      {/* Tabelle */}
      {isLoading ? (
        <p className="text-ink-muted text-sm">Lade…</p>
      ) : angezeigt.length === 0 ? (
        <div className="text-center py-16 text-ink-muted">
          {liste.length === 0
            ? 'Keine Offenen Posten vorhanden.'
            : 'Kein Eintrag entspricht dem Filter.'}
        </div>
      ) : (
        <div className="bg-panel border border-line rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-panel-2 text-xs font-semibold text-ink-muted uppercase tracking-wider">
                <th className="px-4 py-3 text-left">Rechnung</th>
                <th className="px-4 py-3 text-left">Datum</th>
                <th className="px-4 py-3 text-left">Kunde</th>
                <th className="px-4 py-3 text-left">Zahlbar bis</th>
                <th className="px-4 py-3 text-right">Betrag</th>
                <th className="px-4 py-3 text-right">Bezahlt</th>
                <th className="px-4 py-3 text-right">Rest</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {angezeigt.map((op, idx) => (
                <tr key={op.id} className={`border-b border-line last:border-0 ${idx % 2 === 0 ? 'bg-panel' : 'bg-panel-2/40'}`}>
                  <td className="px-4 py-3 font-mono text-ink-muted text-xs">
                    {op.sammelrechnungId
                      ? <button type="button" className="text-brand-600 hover:underline" onClick={() => navigate(`/beleg-archiv?art=rechnung&id=${op.sammelrechnungId}`)}>{postenBeleg(op)}</button>
                      : postenBeleg(op)}
                  </td>
                  <td className="px-4 py-3 text-ink-muted">
                    {new Date(op.datum).toLocaleDateString('de-AT')}
                  </td>
                  <td className="px-4 py-3 font-medium text-ink">
                    {op.kunde?.bezeichnung ?? '–'}
                  </td>
                  <td className={`px-4 py-3 ${ueberfaellig(op, heute) ? 'font-semibold text-red-600' : 'text-ink-muted'}`}>
                    {op.faelligAm ? formatDatumDe(op.faelligAm) : '–'}
                    {op.status !== 'bezahlt' && op.mahnungen.length > 0 && <span className="block text-xs font-normal text-ink-muted">{mahnungText(op)}</span>}
                  </td>
                  <td className="px-4 py-3 text-right font-mono">{formatPreis(op.betragCent)}</td>
                  <td className="px-4 py-3 text-right font-mono text-green-700">
                    {op.bezahltCent > 0 ? formatPreis(op.bezahltCent) : '–'}
                    {op.zahlungen.length > 0 && <span className="block text-xs">{zahlungenText(op.zahlungen)}</span>}
                  </td>
                  <td className={`px-4 py-3 text-right font-mono font-semibold ${op.restCent > 0 ? 'text-red-600' : 'text-ink-subtle'}`}>
                    {op.restCent > 0 ? formatPreis(op.restCent) : '–'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border ${STATUS_FARBE[op.status]}`}>
                      {OFFENER_POSTEN_STATUS_LABELS[op.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {op.status !== 'bezahlt' && (
                      <button
                        type="button"
                        onClick={() => setZahlungModal({ id: op.id, titel: postenBeleg(op), bezahltCent: op.bezahltCent, restCent: op.restCent })}
                        className="whitespace-nowrap text-xs font-medium text-brand-600 hover:text-brand-700 hover:underline"
                      >
                        Bezahlt …
                      </button>
                    )}
                    {ueberfaellig(op, heute) && op.kundeId && (
                      <button type="button" onClick={() => setMahnung(op)}
                              className="ml-3 whitespace-nowrap text-xs font-medium text-brand-600 hover:text-brand-700 hover:underline">Mahnen …</button>
                    )}
                    {op.bezahltCent > 0 && (
                      <button type="button" disabled={zuruecknehmen.isPending} onClick={() => zuruecknehmen.mutate(op.id)}
                              className="ml-3 text-xs text-ink-muted hover:underline">Zurücknehmen</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ZahlungDialog posten={zahlungModal} onClose={() => setZahlungModal(null)} />
      {mahnung && <MahnungDialog key={mahnung.id} posten={mahnung} heute={heute} onClose={() => setMahnung(null)} />}
    </div>
  )
}
