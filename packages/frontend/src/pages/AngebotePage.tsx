import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { einzelbetrag, einzelpreis, formatBelegnummer, formatMenge, formatRabatt, istNettobeleg } from '@kassa/shared'
import type { AngebotResponse, AngebotStatus, AngebotUpdate, LiferscheinResponse, LiferscheinStatus, SammelrechnungResponse, SerialZuweisung } from '@kassa/shared'
import { ANGEBOT_STATUS_LABELS, LIEFERSCHEIN_STATUS_LABELS } from '@kassa/shared'
import { angebotApi, artikelApi, auftragApi, lieferscheinApi } from '../lib/api'
import { getAuth } from '../lib/auth'
import { getKasseIdentity } from '../lib/kasse'
import { formatPreis } from '../lib/format'
import { Button } from '../components/ui/Button'
import { Modal } from '../components/ui/Modal'
import { useVerrechnen } from '../components/LieferscheinAktionen'
import { SerialAuswahlModal, type SerialPos } from '../components/SerialAuswahlModal'
import { BelegErfassenDialog } from '../components/BelegErfassenDialog'
import { fehlerText } from '../lib/fehler'
import { AusgabeDialog } from '../components/AusgabeDialog'
import { druckeAngebot, druckeLiferschein, druckeSammelrechnung } from '../lib/rechnung'
import { ladeRechnungMandant } from '../lib/rechnung-mandant'
import { sammelrechnungApi } from '../lib/api'

// ---------------------------------------------------------------------------
// Status-Badge
// ---------------------------------------------------------------------------

const STATUS_FARBE: Record<AngebotStatus, string> = {
  offen:      'bg-blue-100 text-blue-800 border-blue-200',
  angenommen: 'bg-green-100 text-green-800 border-green-200',
  abgelehnt:  'bg-red-100 text-red-800 border-red-200',
  abgelaufen: 'bg-panel-2 text-ink-muted border-line',
}

function StatusBadge({ status }: { status: AngebotStatus }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${STATUS_FARBE[status]}`}>
      {ANGEBOT_STATUS_LABELS[status]}
    </span>
  )
}

// ---------------------------------------------------------------------------
// AngebotDetail-Modal
// ---------------------------------------------------------------------------

interface AngebotDetailProps {
  angebot:  AngebotResponse
  onClose:  () => void
  onUpdate: (id: string, input: AngebotUpdate) => void
  updating: boolean
  onBearbeiten: () => void
}

const LS_STATUS_FARBE: Record<LiferscheinStatus, string> = {
  offen:         'bg-blue-100 text-blue-800 border-blue-200',
  abgeschlossen: 'bg-panel-2 text-ink-muted border-line',
  storniert:     'bg-red-100 text-red-700 border-red-200',
}

function AngebotDetailModal({ angebot, onClose, onUpdate, updating, onBearbeiten }: AngebotDetailProps) {
  const qc = useQueryClient()
  const [neuerStatus, setNeuerStatus] = useState<AngebotStatus>(angebot.status)

  const auth = getAuth()

  const { data: lieferscheine = [], isSuccess: lsGeladen } = useQuery({
    queryKey: ['lieferscheine', 'angebot', angebot.id],
    queryFn:  () => lieferscheinApi.list({ angebotId: angebot.id }),
  })

  const handleDrucken = async () => {
    if (!auth) return
    druckeAngebot(angebot, await ladeRechnungMandant(auth.mandant))
  }

  // Aus dem Angebot wird ein Auftrag; geliefert wird dann dort
  const navigate = useNavigate()
  const auftragMutation = useMutation({
    mutationFn: () => auftragApi.create({ angebotId: angebot.id }),
    onSuccess: (auftrag) => {
      void qc.invalidateQueries({ queryKey: ['angebote'] })
      void qc.invalidateQueries({ queryKey: ['auftraege'] })
      navigate(`/auftraege?id=${auftrag.id}`)
    },
  })

  const identity = getKasseIdentity()!
  const [serialModalOffen, setSerialModalOffen] = useState(false)

  const artikelQuery = useQuery({
    queryKey: ['artikel', identity.mandantId, true],
    queryFn:  () => artikelApi.list(identity.mandantId, true),
  })
  // Positionen dieses Angebots, deren Artikel Seriennummern führt
  const serialArtikelIds = new Set((artikelQuery.data ?? []).filter(a => a.seriennummernAktiv).map(a => a.id))
  const serialPositionen: SerialPos[] = angebot.positionen
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => !!p.artikelId && serialArtikelIds.has(p.artikelId))
    .map(({ p, i }) => ({ positionIndex: i, bezeichnung: p.bezeichnung, menge: p.menge, artikelId: p.artikelId! }))

  // Ausgabe-Ziel des einheitlichen Dialogs (Lieferschein ODER Rechnung)
  const [ausgabe, setAusgabe] = useState<
    | { art: 'lieferschein'; ls: LiferscheinResponse }
    | { art: 'rechnung';     sr: SammelrechnungResponse }
    | null
  >(null)

  const lieferscheinMutation = useMutation({
    mutationFn: (serialZuweisungen?: SerialZuweisung[]) =>
      lieferscheinApi.create({ angebotId: angebot.id, ...(serialZuweisungen ? { serialZuweisungen, seriennummernErfassen: true } : {}) }),
    onSuccess: (ls) => {
      qc.invalidateQueries({ queryKey: ['lieferscheine', 'angebot', angebot.id] })
      qc.invalidateQueries({ queryKey: ['seriennummern'] })
      setSerialModalOffen(false)
      // Kein Zwangsdruck mehr: der Kassier wählt drucken / Mail / ohne Druck weiter
      setAusgabe({ art: 'lieferschein', ls })
    },
  })

  const verrechnen = useVerrechnen(sr => setAusgabe({ art: 'rechnung', sr }))

  // Ist schon ein Auftrag oder Lieferschein daraus geworden, passten die Belege sonst nicht mehr zusammen
  const bearbeitbar = !angebot.auftrag && lsGeladen && lieferscheine.every(ls => ls.status === 'storniert')
  const offeneLs = lieferscheine.filter(ls => ls.status === 'offen')

  const AENDERBARE_STATI: AngebotStatus[] = ['offen', 'angenommen', 'abgelehnt', 'abgelaufen']

  return (
    <div className="space-y-5">
      {/* Kopfdaten */}
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
        <div>
          <span className="text-ink-muted block text-xs uppercase tracking-wide mb-0.5">Angebotsnummer</span>
          <span className="font-mono font-semibold">{formatBelegnummer('angebot', angebot.nummer)}</span>
        </div>
        <div>
          <span className="text-ink-muted block text-xs uppercase tracking-wide mb-0.5">Datum</span>
          <span>{new Date(angebot.datum).toLocaleDateString('de-AT')}</span>
        </div>
        {angebot.gueltigBis && (
          <div>
            <span className="text-ink-muted block text-xs uppercase tracking-wide mb-0.5">Gültig bis</span>
            <span className={new Date(angebot.gueltigBis) < new Date() ? 'text-red-600 font-medium' : ''}>
              {angebot.gueltigBis}
            </span>
          </div>
        )}
        <div>
          <span className="text-ink-muted block text-xs uppercase tracking-wide mb-0.5">Status</span>
          <StatusBadge status={angebot.status} />
        </div>
        {angebot.kunde && (
          <div className="col-span-2">
            <span className="text-ink-muted block text-xs uppercase tracking-wide mb-0.5">Kunde</span>
            <span className="font-medium">{angebot.kunde.bezeichnung}</span>
            {angebot.kunde.email && <span className="text-ink-muted ml-2 text-xs">{angebot.kunde.email}</span>}
          </div>
        )}
      </div>

      {/* Positionen */}
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide">Positionen</p>
          {bearbeitbar && <Button size="sm" variant="secondary" onClick={onBearbeiten}>✎ Bearbeiten</Button>}
        </div>
        {(angebot.auftrag || (lsGeladen && !bearbeitbar)) && (
          <p className="mb-2 text-xs text-ink-muted">
            {angebot.auftrag
              ? 'Aus diesem Angebot ist schon ein Auftrag geworden. Änderungen machst du im Auftrag.'
              : 'Zu diesem Angebot gibt es schon einen Lieferschein. Zum Bearbeiten zuerst den Lieferschein stornieren.'}
          </p>
        )}
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-ink-muted">
              <th className="text-left pb-1.5 font-medium">Bezeichnung</th>
              <th className="text-center pb-1.5 font-medium w-16">Menge</th>
              <th className="text-right pb-1.5 font-medium w-24">Einzelpreis{istNettobeleg(angebot.positionen) ? ' netto' : ''}</th>
              <th className="text-right pb-1.5 font-medium w-24">Gesamt{istNettobeleg(angebot.positionen) ? ' netto' : ''}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {angebot.positionen.map((p, i) => (
              <tr key={i}>
                <td className="py-1.5 text-ink">{p.bezeichnung}{p.zusatz && <span className="block whitespace-pre-line text-xs text-ink-subtle">{p.zusatz}</span>}</td>
                <td className="py-1.5 text-center text-ink-muted">{formatMenge(p.menge)}</td>
                <td className="py-1.5 text-right font-mono text-ink">{formatPreis(einzelpreis(p))}{p.rabattProzent ? <span className="block text-xs text-ink-subtle">− {formatRabatt(p.rabattProzent)}</span> : null}</td>
                <td className="py-1.5 text-right font-mono font-medium">{formatPreis(einzelbetrag(p))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line-strong">
              <td colSpan={3} className="pt-2 text-sm font-bold text-right pr-2">Angebotssumme{istNettobeleg(angebot.positionen) ? ' inkl. MwSt' : ''}</td>
              <td className="pt-2 text-right font-mono font-bold text-base">{formatPreis(angebot.gesamtbetragCent)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {angebot.notiz && (
        <div className="bg-panel-2 rounded-md border border-line px-3 py-2 text-sm text-ink">
          <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide mb-1">Notiz</p>
          <p className="whitespace-pre-wrap">{angebot.notiz}</p>
        </div>
      )}

      {/* Status ändern */}
      <div className="space-y-2 pt-1 border-t border-line">
        <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide">Status ändern</p>
        <div className="flex flex-wrap gap-2">
          {AENDERBARE_STATI.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setNeuerStatus(s)}
              className={`px-3 py-1.5 rounded-md border text-sm font-medium transition ${
                neuerStatus === s
                  ? 'bg-brand-600 border-brand-600 text-white'
                  : 'border-line-strong text-ink hover:border-brand-400'
              }`}
            >
              {ANGEBOT_STATUS_LABELS[s]}
            </button>
          ))}
        </div>
        {neuerStatus !== angebot.status && (
          <Button
            onClick={() => onUpdate(angebot.id, { status: neuerStatus })}
            loading={updating}
            className="mt-1"
          >
            Status auf „{ANGEBOT_STATUS_LABELS[neuerStatus]}" setzen
          </Button>
        )}
      </div>

      {/* Lieferscheine zu diesem Angebot */}
      <div className="space-y-2 pt-1 border-t border-line">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide">
            Lieferscheine
          </p>
          <span className="flex flex-wrap justify-end gap-2">
          {angebot.auftrag ? (
            <Button size="sm" onClick={() => navigate(`/auftraege?id=${angebot.auftrag!.id}`)}>
              → Auftrag {formatBelegnummer('auftrag', angebot.auftrag.nummer)} öffnen
            </Button>
          ) : (<>
          <Button size="sm" onClick={() => auftragMutation.mutate()} loading={auftragMutation.isPending}>
            → Auftrag anlegen
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => serialPositionen.length > 0 ? setSerialModalOffen(true) : lieferscheinMutation.mutate(undefined)}
            loading={lieferscheinMutation.isPending}
          >
            → In Lieferschein übernehmen
          </Button>
          </>)}
          </span>
        </div>
        {(auftragMutation.error ?? lieferscheinMutation.error) && (
          <p className="text-sm text-red-600" role="alert">
            {fehlerText(auftragMutation.error ?? lieferscheinMutation.error)}
          </p>
        )}

        {lieferscheine.length === 0 ? (
          <p className="text-xs text-ink-subtle py-2">Noch keine Lieferscheine erstellt.</p>
        ) : (
          <div className="border border-line rounded-md overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-panel-2 border-b border-line">
                <tr>
                  <th className="text-left px-3 py-1.5 text-xs font-semibold text-ink-muted">Nr.</th>
                  <th className="text-left px-3 py-1.5 text-xs font-semibold text-ink-muted">Datum</th>
                  <th className="text-left px-3 py-1.5 text-xs font-semibold text-ink-muted">Status</th>
                  <th className="px-3 py-1.5 w-16" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {lieferscheine.map((ls: LiferscheinResponse) => (
                  <tr key={ls.id} className="hover:bg-panel-2">
                    <td className="px-3 py-2 font-mono font-medium text-ink">
                      {formatBelegnummer('lieferschein', ls.nummer)}
                    </td>
                    <td className="px-3 py-2 text-ink-muted">
                      {new Date(ls.datum).toLocaleDateString('de-AT')}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${LS_STATUS_FARBE[ls.status as LiferscheinStatus]}`}>
                        {LIEFERSCHEIN_STATUS_LABELS[ls.status as LiferscheinStatus]}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setAusgabe({ art: 'lieferschein', ls })}
                        className="text-xs text-brand-600 hover:underline"
                      >
                        Ausgabe …
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {offeneLs.length > 0 && (
          <div className="space-y-2">
            {verrechnen.feld}
            {verrechnen.error ? <p className="text-sm text-red-600" role="alert">{fehlerText(verrechnen.error)}</p> : null}
            <Button
              variant="secondary"
              onClick={() => verrechnen.mutate(offeneLs.map(ls => ls.id))}
              loading={verrechnen.isPending}
              disabled={verrechnen.gesperrt}
              className="w-full text-sm"
            >
              Sammelrechnung aus {offeneLs.length} offenen Lieferschein{offeneLs.length !== 1 ? 'en' : ''}
            </Button>
            {verrechnen.dialog}
          </div>
        )}
      </div>

      {/* Aktionen */}
      <div className="flex gap-2 pt-1">
        <Button variant="secondary" onClick={handleDrucken} className="flex-1">
          Angebot PDF
        </Button>
        <Button variant="secondary" onClick={onClose} className="flex-1">
          Schließen
        </Button>
      </div>

      {/* Einheitlicher Ausgabe-Dialog für Lieferschein und Rechnung */}
      <AusgabeDialog
        open={ausgabe !== null}
        onClose={() => setAusgabe(null)}
        titel={ausgabe?.art === 'rechnung'
          ? `Rechnung ${formatBelegnummer('rechnung', ausgabe.sr.nummer)} ausgeben`
          : ausgabe?.art === 'lieferschein'
            ? `Lieferschein ${formatBelegnummer('lieferschein', ausgabe.ls.nummer)} ausgeben`
            : 'Ausgabe wählen'}
        beschreibung={ausgabe?.art === 'lieferschein'
          ? 'Der Bon zeigt Mengen und Seriennummern (ohne Preise) mit Unterschriftsfeld.'
          : 'Der Bon zeigt Positionen mit Preisen, USt-Aufteilung und Gesamtbetrag.'}
        {...(ausgabe?.art === 'rechnung' && ausgabe.sr.kunde?.email
          ? { mailVorschlag: ausgabe.sr.kunde.email }
          : ausgabe?.art === 'lieferschein' && ausgabe.ls.kunde?.email
            ? { mailVorschlag: ausgabe.ls.kunde.email }
            : {})}
        onAusgabe={async (ziel) => {
          if (!ausgabe) return
          const istLs = ausgabe.art === 'lieferschein'
          const id    = istLs ? ausgabe.ls.id : ausgabe.sr.id
          const api   = istLs ? lieferscheinApi : sammelrechnungApi
          switch (ziel.art) {
            case 'bon':     await api.drucken(id, identity.kasseId); break
            case 'drucker': await api.drucken(id, identity.kasseId, ziel.druckerId); break
            case 'mail':    await api.email(id, ziel.empfaenger); break
            case 'a4':
              if (auth) {
                const m = await ladeRechnungMandant(auth.mandant)
                if (istLs) druckeLiferschein(ausgabe.ls, m)
                else       druckeSammelrechnung(ausgabe.sr, m)
              }
              break
            case 'keine': break
          }
        }}
      />

      <SerialAuswahlModal
        positionen={serialPositionen}
        open={serialModalOffen}
        loading={lieferscheinMutation.isPending}
        onConfirm={(zuweisungen) => lieferscheinMutation.mutate(zuweisungen)}
        onClose={() => setSerialModalOffen(false)}
        title="Seriennummern für den Lieferschein wählen"
        erfassen
        {...(lieferscheinMutation.error ? { fehler: fehlerText(lieferscheinMutation.error) } : {})}
        confirmLabel="Lieferschein erstellen"
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Hauptseite
// ---------------------------------------------------------------------------

const STATUS_FILTER: Array<{ label: string; value: AngebotStatus | 'alle' }> = [
  { label: 'Alle',        value: 'alle' },
  { label: 'Offen',       value: 'offen' },
  { label: 'Angenommen',  value: 'angenommen' },
  { label: 'Abgelehnt',   value: 'abgelehnt' },
  { label: 'Abgelaufen',  value: 'abgelaufen' },
]

export function AngebotePage() {
  const qc = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<AngebotStatus | 'alle'>('alle')
  const [gewaehlt, setGewaehlt] = useState<AngebotResponse | null>(null)
  const [neu, setNeu] = useState(false)
  const [bearbeiten, setBearbeiten] = useState(false)

  const angeboteQuery = useQuery({
    queryKey: ['angebote', statusFilter],
    queryFn:  () => angebotApi.list(statusFilter !== 'alle' ? { status: statusFilter } : {}),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: AngebotUpdate }) =>
      angebotApi.update(id, input),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ['angebote'] })
      setGewaehlt(updated)
    },
  })

  const angebote = angeboteQuery.data ?? []

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <h1 className="text-xl font-bold text-ink">Angebote</h1>
        <span className="flex items-center gap-3 text-sm text-ink-muted">
          {angebote.length} Angebot{angebote.length !== 1 ? 'e' : ''}
          <Button size="sm" onClick={() => setNeu(true)}>+ Neues Angebot</Button>
        </span>
      </div>
      <BelegErfassenDialog
        art={neu || (bearbeiten && gewaehlt) ? 'angebot' : null}
        {...(bearbeiten && gewaehlt ? { angebot: gewaehlt } : {})}
        onClose={() => { setNeu(false); setBearbeiten(false) }}
        onFertig={(e) => { void qc.invalidateQueries({ queryKey: ['angebote'] }); if (e.art === 'angebot') setGewaehlt(e.beleg) }}
      />

      {/* Status-Filter */}
      <div className="mb-4 flex flex-wrap gap-2">
        {STATUS_FILTER.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setStatusFilter(f.value)}
            className={`px-3 py-1.5 rounded-full text-sm font-medium border transition ${
              statusFilter === f.value
                ? 'bg-brand-600 border-brand-600 text-white'
                : 'bg-panel border-line-strong text-ink-muted hover:border-brand-400'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Liste */}
      <div className="bg-panel rounded-lg shadow-sm border border-line overflow-x-auto">
        {angeboteQuery.isLoading ? (
          <p className="text-sm text-ink-subtle text-center py-12">Wird geladen…</p>
        ) : angebote.length === 0 ? (
          <div className="text-center py-16 text-ink-subtle">
            <p className="text-4xl mb-3">📋</p>
            <p className="text-sm font-medium">Keine Angebote vorhanden</p>
            <p className="text-xs mt-1">Lege eines mit „Neues Angebot“ an oder erstelle es an der Kasse im Angebot-Modus.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-panel-2 border-b border-line">
              <tr>
                <th className="text-left px-4 py-3 font-semibold text-xs uppercase tracking-wide text-ink-muted">Nr.</th>
                <th className="text-left px-4 py-3 font-semibold text-xs uppercase tracking-wide text-ink-muted">Datum</th>
                <th className="text-left px-4 py-3 font-semibold text-xs uppercase tracking-wide text-ink-muted">Kunde</th>
                <th className="text-left px-4 py-3 font-semibold text-xs uppercase tracking-wide text-ink-muted">Gültig bis</th>
                <th className="text-left px-4 py-3 font-semibold text-xs uppercase tracking-wide text-ink-muted">Status</th>
                <th className="text-right px-4 py-3 font-semibold text-xs uppercase tracking-wide text-ink-muted">Betrag</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {angebote.map((a) => {
                const istAbgelaufen = a.gueltigBis && new Date(a.gueltigBis) < new Date() && a.status === 'offen'
                return (
                  <tr
                    key={a.id}
                    className="hover:bg-panel-2 transition cursor-pointer"
                    onClick={() => setGewaehlt(a)}
                  >
                    <td className="px-4 py-3 font-mono font-medium text-ink">
                      {formatBelegnummer('angebot', a.nummer)}
                    </td>
                    <td className="px-4 py-3 text-ink-muted">
                      {new Date(a.datum).toLocaleDateString('de-AT')}
                    </td>
                    <td className="px-4 py-3 text-ink">
                      {a.kunde?.bezeichnung ?? <span className="text-ink-subtle italic">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      {a.gueltigBis ? (
                        <span className={istAbgelaufen ? 'text-red-600 font-medium' : 'text-ink-muted'}>
                          {a.gueltigBis}
                        </span>
                      ) : (
                        <span className="text-ink-subtle">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-ink">
                      {formatPreis(a.gesamtbetragCent)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setGewaehlt(a) }}
                        className="text-xs text-brand-600 hover:underline font-medium"
                      >
                        Details
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Detail-Modal */}
      <Modal
        open={!!gewaehlt && !bearbeiten}
        onClose={() => setGewaehlt(null)}
        title={gewaehlt ? `Angebot ${formatBelegnummer('angebot', gewaehlt.nummer)}` : ''}
        size="lg"
      >
        {gewaehlt && (
          <AngebotDetailModal
            angebot={gewaehlt}
            onClose={() => setGewaehlt(null)}
            onUpdate={(id, input) => updateMutation.mutate({ id, input })}
            updating={updateMutation.isPending}
            onBearbeiten={() => setBearbeiten(true)}
          />
        )}
      </Modal>
    </div>
  )
}
