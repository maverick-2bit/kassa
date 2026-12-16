/**
 * ModifikatorenPage — Verwaltung aller Modifikator-Gruppen und Optionen.
 *
 * Funktionen:
 *  - Gruppen anlegen / bearbeiten / deaktivieren
 *  - Optionen (Modifikatoren) pro Gruppe anlegen / bearbeiten / deaktivieren
 *  - Artikel-Zuweisung: welche Artikel haben welche Gruppen
 *  - Lagerstand pro Option setzen
 */

import { useState, useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  Artikel,
  Modifikator,
  ModifikatorAktualisieren,
  ModifikatorErstellen,
  ModifikatorGruppe,
  ModifikatorGruppeAktualisieren,
  ModifikatorGruppeErstellen,
} from '@kassa/shared'
import { artikelApi, modifikatorApi } from '../lib/api'
import { getKasseIdentity } from '../lib/kasse'
import { formatPreis, parseEuroToCent } from '../lib/format'
import { Modal } from '../components/ui/Modal'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { OptionenImportModal } from '../components/OptionenImportModal'
import { BepreisteVariantenAnsicht, useBepreisteVarianten } from '../components/BepreisteVariantenAnsicht'
import { exportOptionenVorlage } from '../lib/optionen-excel'

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

function aufschlagLabel(cent: number): string {
  if (cent === 0) return 'Kein Aufschlag'
  const prefix = cent > 0 ? '+' : ''
  return `${prefix}${formatPreis(cent)}`
}

// ---------------------------------------------------------------------------
// Hauptseite
// ---------------------------------------------------------------------------

export function ModifikatorenPage() {
  const identity   = getKasseIdentity()!
  const qc         = useQueryClient()

  // ── State ─────────────────────────────────────────────────────────────────
  const [gewählteGruppeId,   setGewählteGruppeId]   = useState<string | null>(null)
  const [gruppeModalOpen,    setGruppeModalOpen]    = useState(false)
  const [editingGruppe,      setEditingGruppe]      = useState<ModifikatorGruppe | null>(null)
  const [modModalOpen,       setModModalOpen]       = useState(false)
  const [editingMod,         setEditingMod]         = useState<Modifikator | null>(null)
  const [bestandModal,       setBestandModal]       = useState<{ mod: Modifikator } | null>(null)
  const [zuweisungModal,     setZuweisungModal]     = useState<{ gruppe: ModifikatorGruppe } | null>(null)
  const [fehler,             setFehler]             = useState<string | null>(null)
  const [importOpen,         setImportOpen]         = useState(false)
  // Zweite Ansicht: Artikel, deren Preis an der Option haengt (Bier 0,00 + „0,5l" +5,00)
  const [ansicht,            setAnsicht]            = useState<'gruppen' | 'varianten'>('gruppen')

  // ── Queries ───────────────────────────────────────────────────────────────
  const gruppenQuery = useQuery({
    queryKey: ['modifikator-gruppen'],
    queryFn:  () => modifikatorApi.listeGruppen(),
  })

  // Nur aktive: zuweisbar sind nur Artikel, die noch verkauft werden
  // (bestehende Zuweisungen deaktivierter Artikel bleiben beim Speichern unangetastet)
  const artikel = useQuery({
    queryKey: ['artikel', identity.mandantId, true],
    queryFn:  () => artikelApi.list(identity.mandantId, true),
  })

  const zuweisungenQuery = useQuery({
    queryKey: ['artikel-modifikator-gruppen'],
    queryFn:  () => modifikatorApi.listeArtikelZuweisungen(),
  })

  // Gewählte Gruppe automatisch auswählen (erste, wenn keine gewählt)
  const gruppen = gruppenQuery.data ?? []
  useEffect(() => {
    if (!gewählteGruppeId && gruppen.length > 0) {
      setGewählteGruppeId(gruppen[0]?.id ?? null)
    }
  }, [gruppen, gewählteGruppeId])

  const gewählteGruppe = gruppen.find(g => g.id === gewählteGruppeId) ?? null

  // Anzahl offener bepreister Varianten — steht am Umschalter, auch wenn die Ansicht zu ist
  const { anzahl: variantenAnzahl } = useBepreisteVarianten(gruppen)

  // Anzahl Artikel pro Gruppe
  const artikelAnzahlProGruppe = (gruppeId: string) =>
    (zuweisungenQuery.data ?? []).filter(z => z.gruppeId === gruppeId).length

  // ── Gruppen-Mutationen ────────────────────────────────────────────────────
  const erstelleGruppe = useMutation({
    mutationFn: (input: ModifikatorGruppeErstellen) =>
      modifikatorApi.erstelleGruppe(input),
    onSuccess: (neue) => {
      qc.invalidateQueries({ queryKey: ['modifikator-gruppen'] })
      setGruppeModalOpen(false)
      setGewählteGruppeId(neue.id)
    },
    onError: (e) => setFehler(e instanceof Error ? e.message : 'Fehler'),
  })

  const aktualisiereGruppe = useMutation({
    mutationFn: ({ id, input }: { id: string; input: ModifikatorGruppeAktualisieren }) =>
      modifikatorApi.aktualisiereGruppe(id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['modifikator-gruppen'] })
      setGruppeModalOpen(false)
      setEditingGruppe(null)
    },
    onError: (e) => setFehler(e instanceof Error ? e.message : 'Fehler'),
  })

  const loescheGruppe = useMutation({
    mutationFn: (id: string) => modifikatorApi.loescheGruppe(id),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['modifikator-gruppen'] })
      if (gewählteGruppeId === id) setGewählteGruppeId(null)
    },
    onError: (e) => setFehler(e instanceof Error ? e.message : 'Fehler'),
  })

  // ── Modifikator-Mutationen ────────────────────────────────────────────────
  const erstelleMod = useMutation({
    mutationFn: ({ gruppeId, input }: { gruppeId: string; input: ModifikatorErstellen }) =>
      modifikatorApi.erstelleModifikator(gruppeId, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['modifikator-gruppen'] })
      setModModalOpen(false)
      setEditingMod(null)
    },
    onError: (e) => setFehler(e instanceof Error ? e.message : 'Fehler'),
  })

  const aktualisiereMod = useMutation({
    mutationFn: ({ id, input }: { id: string; input: ModifikatorAktualisieren }) =>
      modifikatorApi.aktualisiereModifikator(id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['modifikator-gruppen'] })
      setModModalOpen(false)
      setBestandModal(null)
      setEditingMod(null)
    },
    onError: (e) => setFehler(e instanceof Error ? e.message : 'Fehler'),
  })

  const loescheMod = useMutation({
    mutationFn: (id: string) => modifikatorApi.loescheModifikator(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['modifikator-gruppen'] }),
    onError: (e) => setFehler(e instanceof Error ? e.message : 'Fehler'),
  })

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 md:px-6 py-4 border-b border-line bg-panel shrink-0">
        <div>
          <h1 className="text-xl font-bold text-ink">Artikel-Optionen</h1>
          <p className="text-sm text-ink-muted mt-0.5">
            Varianten, Beilagen und Extras — z. B. Größe, Sauce, Garstufe
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Umschalter: Gruppenpflege oder die Artikel, deren Preis an der Option haengt */}
          <div className="flex rounded-lg border border-line overflow-hidden mr-2">
            {([
              ['gruppen',   'Gruppen',             null],
              ['varianten', 'Bepreiste Varianten', variantenAnzahl],
            ] as const).map(([wert, text, zahl]) => (
              <button
                key={wert}
                onClick={() => setAnsicht(wert)}
                className={`px-3 py-1.5 text-sm transition-colors ${
                  ansicht === wert ? 'bg-brand-500 text-white font-medium' : 'bg-panel text-ink hover:bg-panel-2'
                }`}
              >
                {text}
                {zahl != null && zahl > 0 && (
                  <span className={`ml-1.5 text-[11px] px-1.5 py-0.5 rounded-full ${
                    ansicht === wert ? 'bg-white/25' : 'bg-red-100 text-red-700'
                  }`}>
                    {zahl}
                  </span>
                )}
              </button>
            ))}
          </div>
          <Button
            variant="secondary"
            onClick={() => { void exportOptionenVorlage() }}
            title="Leere Excel-Vorlage für den Optionen-Import herunterladen"
          >
            Vorlage
          </Button>
          <Button variant="secondary" onClick={() => setImportOpen(true)}>
            Importieren
          </Button>
          <Button
            onClick={() => { setEditingGruppe(null); setGruppeModalOpen(true) }}
          >
            + Neue Gruppe
          </Button>
        </div>
      </div>

      {fehler && (
        <div className="mx-6 mt-3 px-4 py-2 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm flex items-center justify-between">
          {fehler}
          <button onClick={() => setFehler(null)} className="ml-2 text-red-400 hover:text-red-600">✕</button>
        </div>
      )}

      {gruppenQuery.isLoading ? (
        <div className="flex-1 flex items-center justify-center text-ink-subtle text-sm">Wird geladen…</div>
      ) : ansicht === 'varianten' ? (
        <BepreisteVariantenAnsicht gruppen={gruppen} />
      ) : gruppen.length === 0 ? (
        <LeereZustand onNeu={() => setGruppeModalOpen(true)} />
      ) : (
        // Am Handy untereinander (Liste oben, begrenzt hoch), ab Tablet nebeneinander
        <div className="flex-1 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
          {/* Linke Spalte: Gruppen-Liste */}
          <div className="w-full md:w-64 max-h-64 md:max-h-none shrink-0 border-b md:border-b-0 md:border-r border-line bg-panel-2 overflow-y-auto flex flex-col">
            <div className="px-3 py-2 text-xs font-semibold text-ink-muted uppercase tracking-wide">
              Gruppen
            </div>
            {gruppen.map(gruppe => {
              const aktiv    = gruppe.id === gewählteGruppeId
              const anzahlMods = gruppe.modifikatoren.filter(m => m.aktiv).length
              const anzahlArtikel = artikelAnzahlProGruppe(gruppe.id)
              return (
                <button
                  key={gruppe.id}
                  onClick={() => setGewählteGruppeId(gruppe.id)}
                  className={`w-full text-left px-3 py-2.5 flex items-start gap-2 border-l-2 transition-colors ${
                    aktiv
                      ? 'border-brand-500 bg-panel text-brand-700'
                      : 'border-transparent hover:bg-panel hover:border-line-strong text-ink'
                  } ${!gruppe.aktiv ? 'opacity-50' : ''}`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{gruppe.name}</div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                        gruppe.typ === 'pflicht'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-panel-2 text-ink-muted'
                      }`}>
                        {gruppe.typ === 'pflicht' ? 'Pflicht' : 'Optional'}
                      </span>
                      <span className="text-[10px] text-ink-subtle">
                        {anzahlMods} Option{anzahlMods !== 1 ? 'en' : ''}
                      </span>
                    </div>
                    {anzahlArtikel > 0 && (
                      <div className="text-[10px] text-ink-subtle mt-0.5">
                        {anzahlArtikel} Artikel zugewiesen
                      </div>
                    )}
                  </div>
                  {!gruppe.aktiv && (
                    <span className="text-[10px] text-ink-subtle shrink-0 mt-0.5">inaktiv</span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Rechte Spalte: Detail der gewählten Gruppe */}
          <div className="flex-1 min-w-0 md:overflow-y-auto p-4 md:p-6">
            {!gewählteGruppe ? (
              <p className="text-ink-subtle text-sm">Keine Gruppe gewählt.</p>
            ) : (
              <GruppeDetail
                gruppe={gewählteGruppe}
                alleArtikel={artikel.data ?? []}
                zuweisungen={zuweisungenQuery.data ?? []}
                onGruppeBearbeiten={() => { setEditingGruppe(gewählteGruppe); setGruppeModalOpen(true) }}
                onGruppeDeaktivieren={() => {
                  if (confirm(`Gruppe „${gewählteGruppe.name}" ${gewählteGruppe.aktiv ? 'deaktivieren' : 'aktivieren'}?`)) {
                    aktualisiereGruppe.mutate({ id: gewählteGruppe.id, input: { aktiv: !gewählteGruppe.aktiv } })
                  }
                }}
                onGruppeLoeschen={() => {
                  if (confirm(`Gruppe „${gewählteGruppe.name}" wirklich löschen? Alle Optionen werden gelöscht.`)) {
                    loescheGruppe.mutate(gewählteGruppe.id)
                  }
                }}
                onInlineAnlegen={(input) => erstelleMod.mutateAsync({ gruppeId: gewählteGruppe.id, input })}
                onModBearbeiten={(mod) => { setEditingMod(mod); setModModalOpen(true) }}
                onModDeaktivieren={(mod) => aktualisiereMod.mutate({ id: mod.id, input: { aktiv: !mod.aktiv } })}
                onModLoeschen={(mod) => {
                  if (confirm(`Option „${mod.name}" wirklich löschen?`)) loescheMod.mutate(mod.id)
                }}
                onBestandSetzen={(mod) => setBestandModal({ mod })}
                onZuweisungOeffnen={() => setZuweisungModal({ gruppe: gewählteGruppe })}
              />
            )}
          </div>
        </div>
      )}

      <OptionenImportModal
        open={importOpen}
        artikel={artikel.data ?? []}
        onClose={() => setImportOpen(false)}
      />

      {/* Gruppen-Modal */}
      <GruppeFormModal
        open={gruppeModalOpen}
        editing={editingGruppe}
        onClose={() => { setGruppeModalOpen(false); setEditingGruppe(null) }}
        onSave={(input) => {
          if (editingGruppe) {
            aktualisiereGruppe.mutate({ id: editingGruppe.id, input })
          } else {
            erstelleGruppe.mutate(input as ModifikatorGruppeErstellen)
          }
        }}
        loading={erstelleGruppe.isPending || aktualisiereGruppe.isPending}
      />

      {/* Modifikator-Modal */}
      {gewählteGruppe && (
        <ModifikatorFormModal
          open={modModalOpen}
          editing={editingMod}
          gruppeName={gewählteGruppe.name}
          onClose={() => { setModModalOpen(false); setEditingMod(null) }}
          onSave={(input) => {
            if (editingMod) {
              aktualisiereMod.mutate({ id: editingMod.id, input })
            } else {
              erstelleMod.mutate({ gruppeId: gewählteGruppe.id, input: input as ModifikatorErstellen })
            }
          }}
          loading={erstelleMod.isPending || aktualisiereMod.isPending}
        />
      )}

      {/* Lagerstand-Modal */}
      {bestandModal && (
        <LagerstandModal
          mod={bestandModal.mod}
          onClose={() => setBestandModal(null)}
          onSave={(menge) => aktualisiereMod.mutate({
            id: bestandModal.mod.id,
            input: { lagerstandMenge: menge },
          })}
          loading={aktualisiereMod.isPending}
        />
      )}

      {/* Zuweisung-Modal */}
      {zuweisungModal && (
        <ArtikelZuweisungModal
          gruppe={zuweisungModal.gruppe}
          alleArtikel={artikel.data ?? []}
          zuweisungen={zuweisungenQuery.data ?? []}
          onClose={() => { setZuweisungModal(null); qc.invalidateQueries({ queryKey: ['artikel-modifikator-gruppen'] }) }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Gruppen-Detail (rechte Spalte)
// ---------------------------------------------------------------------------

function GruppeDetail({
  gruppe, alleArtikel, zuweisungen,
  onGruppeBearbeiten, onGruppeDeaktivieren, onGruppeLoeschen,
  onInlineAnlegen, onModBearbeiten, onModDeaktivieren, onModLoeschen,
  onBestandSetzen, onZuweisungOeffnen,
}: {
  gruppe:               ModifikatorGruppe
  alleArtikel:          Artikel[]
  zuweisungen:          { artikelId: string; gruppeId: string }[]
  onGruppeBearbeiten:   () => void
  onGruppeDeaktivieren: () => void
  onGruppeLoeschen:     () => void
  onInlineAnlegen:      (input: ModifikatorErstellen) => Promise<unknown>
  onModBearbeiten:      (m: Modifikator) => void
  onModDeaktivieren:    (m: Modifikator) => void
  onModLoeschen:        (m: Modifikator) => void
  onBestandSetzen:      (m: Modifikator) => void
  onZuweisungOeffnen:   () => void
}) {
  const zugewieseneArtikelIds = new Set(
    zuweisungen.filter(z => z.gruppeId === gruppe.id).map(z => z.artikelId)
  )
  const zugewieseneArtikel = alleArtikel.filter(a => zugewieseneArtikelIds.has(a.id))

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Gruppen-Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-ink">{gruppe.name}</h2>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
              gruppe.typ === 'pflicht' ? 'bg-red-100 text-red-700' : 'bg-panel-2 text-ink-muted'
            }`}>
              {gruppe.typ === 'pflicht' ? 'Pflicht' : 'Optional'}
            </span>
            {!gruppe.aktiv && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-panel-2 text-ink-muted">Inaktiv</span>
            )}
          </div>
          {gruppe.maxAuswahl && (
            <p className="text-sm text-ink-muted mt-1">Maximal {gruppe.maxAuswahl} Auswahl</p>
          )}
          {gruppe.jeAuswahlArtikel && (
            <p className="text-sm text-ink-muted mt-1">Jede Auswahl wird ein eigener Artikel</p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="secondary" onClick={onGruppeBearbeiten}>Bearbeiten</Button>
          <Button
            variant="secondary"
            onClick={onGruppeDeaktivieren}
          >
            {gruppe.aktiv ? 'Deaktivieren' : 'Aktivieren'}
          </Button>
          <button
            onClick={onGruppeLoeschen}
            className="text-sm text-red-500 hover:text-red-700 px-2 py-1 rounded hover:bg-red-50 transition-colors"
          >
            Löschen
          </button>
        </div>
      </div>

      {/* Optionen */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-ink">Optionen</h3>
        </div>

        {/* Direkte Anlage ohne Dialog: Name · Aufpreis · Lagerstand · ⏎ — nach dem
            Anlegen springt der Fokus zurück auf den Namen für die nächste Option. */}
        <OptionInlineAnlage onAnlegen={onInlineAnlegen} />

        {gruppe.modifikatoren.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed border-line py-8 text-center">
            <p className="text-sm text-ink-subtle">Noch keine Optionen — oben direkt eintippen und mit ⏎ anlegen.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-line overflow-hidden divide-y divide-line">
            {gruppe.modifikatoren.map((mod, idx) => (
              <ModifikatorZeile
                key={mod.id}
                mod={mod}
                index={idx}
                onBearbeiten={() => onModBearbeiten(mod)}
                onDeaktivieren={() => onModDeaktivieren(mod)}
                onLoeschen={() => onModLoeschen(mod)}
                onBestandSetzen={() => onBestandSetzen(mod)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Artikel-Zuweisung */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-ink">
            Zugewiesene Artikel
            <span className="ml-2 text-ink-subtle font-normal">({zugewieseneArtikel.length})</span>
          </h3>
          <Button variant="secondary" onClick={onZuweisungOeffnen}>Zuweisung bearbeiten</Button>
        </div>

        {zugewieseneArtikel.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed border-line py-6 text-center">
            <p className="text-sm text-ink-subtle">
              Noch keinem Artikel zugewiesen.
            </p>
            <button
              onClick={onZuweisungOeffnen}
              className="mt-2 text-sm text-brand-600 hover:text-brand-700"
            >
              Artikel zuweisen →
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {zugewieseneArtikel.map(a => (
              <span
                key={a.id}
                className="inline-flex items-center rounded-lg bg-panel-2 px-3 py-1.5 text-sm text-ink"
              >
                {a.bezeichnung}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Modifikator-Zeile
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Inline-Anlage: Option · Aufpreis · Lagerstand in einer Zeile, ⏎ legt an
// ---------------------------------------------------------------------------

function OptionInlineAnlage({ onAnlegen }: { onAnlegen: (input: ModifikatorErstellen) => Promise<unknown> }) {
  const [name,       setName]       = useState('')
  const [aufpreis,   setAufpreis]   = useState('')
  const [lagerstand, setLagerstand] = useState('')
  const [laeuft,     setLaeuft]     = useState(false)
  const [fehler,     setFehler]     = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const anlegen = async () => {
    const n = name.trim()
    if (!n || laeuft) return
    const cent = aufpreis.trim() === '' ? 0 : parseEuroToCent(aufpreis)
    if (cent === null) { setFehler('Aufpreis nicht lesbar — z. B. 1,50'); return }
    const bestand = lagerstand.trim() === '' ? null : parseInt(lagerstand, 10)
    if (bestand !== null && (!Number.isFinite(bestand) || bestand < 0)) {
      setFehler('Lagerstand muss eine Zahl ≥ 0 sein'); return
    }
    setLaeuft(true)
    setFehler(null)
    try {
      await onAnlegen({ name: n, aufschlagCent: cent, reihenfolge: 0, lagerstandMenge: bestand })
      setName(''); setAufpreis(''); setLagerstand('')
      nameRef.current?.focus()
    } catch (err) {
      setFehler(err instanceof Error ? err.message : String(err))
    } finally {
      setLaeuft(false)
    }
  }

  const beiEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') void anlegen() }

  return (
    <div className="mb-3">
      <div className="flex items-end gap-2 rounded-xl border border-line bg-panel-2 p-3">
        <label className="flex-1 min-w-0">
          <span className="block text-xs text-ink-muted mb-1">Neue Option</span>
          <input
            ref={nameRef}
            value={name}
            onChange={e => { setName(e.target.value); setFehler(null) }}
            onKeyDown={beiEnter}
            placeholder="z. B. Pommes"
            className="w-full rounded-md border border-line-strong px-2.5 py-1.5 text-sm"
          />
        </label>
        <label className="w-24">
          <span className="block text-xs text-ink-muted mb-1">Aufpreis €</span>
          <div className="flex items-center gap-1">
            {/* ±: Handy-Zahlentastaturen haben kein Minus — Rabatt-Optionen
                (z. B. „Pizza klein −2,00") wären dort sonst nicht anlegbar */}
            <button
              type="button"
              onClick={() => setAufpreis(p => p.startsWith('-') ? p.slice(1) : p ? `-${p}` : '-')}
              title="Vorzeichen wechseln (negativ = Rabatt)"
              className={`shrink-0 w-8 rounded-md border px-0 py-1.5 text-sm font-bold transition ${
                aufpreis.startsWith('-')
                  ? 'border-green-500 bg-green-50 text-green-700'
                  : 'border-line-strong text-ink-muted hover:border-brand-400'
              }`}
            >
              ±
            </button>
            <input
              value={aufpreis}
              onChange={e => { setAufpreis(e.target.value); setFehler(null) }}
              onKeyDown={beiEnter}
              placeholder="0,00"
              inputMode="decimal"
              className="w-full rounded-md border border-line-strong px-2.5 py-1.5 text-sm text-right font-mono"
            />
          </div>
        </label>
        <label className="w-24">
          <span className="block text-xs text-ink-muted mb-1">Lagerstand</span>
          <input
            value={lagerstand}
            onChange={e => { setLagerstand(e.target.value); setFehler(null) }}
            onKeyDown={beiEnter}
            placeholder="∞"
            inputMode="numeric"
            className="w-full rounded-md border border-line-strong px-2.5 py-1.5 text-sm text-right font-mono"
          />
        </label>
        <Button onClick={() => void anlegen()} loading={laeuft} disabled={!name.trim()}>
          +
        </Button>
      </div>
      {fehler && <p className="mt-1 text-xs text-red-600">{fehler}</p>}
    </div>
  )
}

function ModifikatorZeile({
  mod, index,
  onBearbeiten, onDeaktivieren, onLoeschen, onBestandSetzen,
}: {
  mod:             Modifikator
  index:           number
  onBearbeiten:    () => void
  onDeaktivieren:  () => void
  onLoeschen:      () => void
  onBestandSetzen: () => void
}) {
  const istAusverkauft  = mod.lagerstandMenge === 0
  const hatLagerstand   = mod.lagerstandMenge !== null

  return (
    <div className={`flex items-center gap-3 px-4 py-3 bg-panel hover:bg-panel-2 transition-colors ${!mod.aktiv ? 'opacity-50' : ''}`}>
      <span className="text-xs text-ink-subtle w-4 text-right shrink-0">{index + 1}</span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-ink">{mod.name}</span>
          {!mod.aktiv && <span className="text-[10px] text-ink-subtle">(inaktiv)</span>}
          {istAusverkauft && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-100 text-red-600 font-medium">Ausverkauft</span>
          )}
        </div>
        <div className="flex items-center gap-3 mt-0.5">
          <span className={`text-xs font-mono ${
            mod.aufschlagCent > 0 ? 'text-orange-600' :
            mod.aufschlagCent < 0 ? 'text-green-600' : 'text-ink-subtle'
          }`}>
            {aufschlagLabel(mod.aufschlagCent)}
          </span>
          {hatLagerstand && (
            <button
              onClick={onBestandSetzen}
              className="text-xs text-ink-subtle hover:text-ink transition-colors"
            >
              Bestand: {mod.lagerstandMenge === 0 ? '0 (ausverkauft)' : mod.lagerstandMenge}
            </button>
          )}
          {!hatLagerstand && (
            <button
              onClick={onBestandSetzen}
              className="text-xs text-ink-subtle hover:text-ink-muted transition-colors"
            >
              + Lagerstand
            </button>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={onBearbeiten}
          className="p-1.5 rounded text-ink-subtle hover:text-ink hover:bg-panel-2 transition-colors text-xs"
          title="Bearbeiten"
        >
          ✏️
        </button>
        <button
          onClick={onDeaktivieren}
          className="p-1.5 rounded text-ink-subtle hover:text-ink hover:bg-panel-2 transition-colors text-xs"
          title={mod.aktiv ? 'Deaktivieren' : 'Aktivieren'}
        >
          {mod.aktiv ? '👁️' : '🚫'}
        </button>
        <button
          onClick={onLoeschen}
          className="p-1.5 rounded text-ink-subtle hover:text-red-500 hover:bg-red-50 transition-colors text-xs"
          title="Löschen"
        >
          🗑️
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Gruppen-Formular-Modal
// ---------------------------------------------------------------------------

function GruppeFormModal({
  open, editing, onClose, onSave, loading,
}: {
  open:    boolean
  editing: ModifikatorGruppe | null
  onClose: () => void
  onSave:  (input: ModifikatorGruppeErstellen | ModifikatorGruppeAktualisieren) => void
  loading: boolean
}) {
  const [name,       setName]       = useState('')
  const [typ,        setTyp]        = useState<'pflicht' | 'optional'>('optional')
  const [maxAuswahl, setMaxAuswahl] = useState<string>('')
  const [jeAuswahl,  setJeAuswahl]  = useState(false)

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? '')
      setTyp(editing?.typ ?? 'optional')
      setMaxAuswahl(editing?.maxAuswahl?.toString() ?? '')
      setJeAuswahl(editing?.jeAuswahlArtikel ?? false)
    }
  }, [open, editing])

  const handleSave = () => {
    if (!name.trim()) return
    const max = maxAuswahl.trim() === '' ? null : parseInt(maxAuswahl, 10)
    onSave({
      name: name.trim(),
      typ,
      maxAuswahl: max && max > 0 ? max : null,
      jeAuswahlArtikel: jeAuswahl,
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Gruppe bearbeiten: ${editing.name}` : 'Neue Gruppe'}
    >
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-ink mb-1">Name</label>
          <Input
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="z. B. Größe, Sauce, Garstufe, Extras…"
            autoFocus
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-ink mb-1">Typ</label>
          <div className="grid grid-cols-2 gap-2">
            {(['optional', 'pflicht'] as const).map(t => (
              <button
                key={t}
                onClick={() => setTyp(t)}
                className={`py-2.5 px-3 rounded-lg border-2 text-sm font-medium transition-colors ${
                  typ === t
                    ? t === 'pflicht'
                      ? 'border-red-500 bg-red-50 text-red-700'
                      : 'border-brand-500 bg-brand-50 text-brand-700'
                    : 'border-line text-ink-muted hover:border-line-strong'
                }`}
              >
                {t === 'pflicht' ? '✱ Pflicht' : '○ Optional'}
                <div className="text-[10px] font-normal mt-0.5 opacity-70">
                  {t === 'pflicht' ? 'Muss ausgewählt werden' : 'Kann übersprungen werden'}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-ink mb-1">
            Max. Auswahl <span className="text-ink-subtle font-normal">(leer = unbegrenzt)</span>
          </label>
          <Input
            type="number"
            min={1}
            value={maxAuswahl}
            onChange={e => setMaxAuswahl(e.target.value)}
            placeholder="z. B. 1 für Radio-Buttons"
          />
        </div>

        <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-line p-3">
          <input
            type="checkbox"
            data-testid="je-auswahl-artikel"
            className="mt-0.5 h-4 w-4 rounded border-line-strong text-brand-600 focus:ring-brand-500"
            checked={jeAuswahl}
            onChange={e => setJeAuswahl(e.target.checked)}
          />
          <div>
            <p className="text-sm font-medium text-ink">Jede Auswahl = eigener Artikel</p>
            <p className="text-xs text-ink-subtle">
              Für Varianten wie „süß / Sommer / weiß" beim Spritzer: Wer drei Optionen wählt, bekommt drei Getränke
              (und 2× „weiß" antippen = zwei Getränke) statt einem Artikel mit drei Optionen. Aus: alle gewählten
              Optionen hängen an einem Artikel (z. B. „mit Senf" und „mit Kren").
            </p>
          </div>
        </label>

        <div className="flex gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} className="flex-1">Abbrechen</Button>
          <Button onClick={handleSave} disabled={!name.trim()} loading={loading} className="flex-1">
            {editing ? 'Speichern' : 'Gruppe erstellen'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Modifikator-Formular-Modal
// ---------------------------------------------------------------------------

function ModifikatorFormModal({
  open, editing, gruppeName, onClose, onSave, loading,
}: {
  open:       boolean
  editing:    Modifikator | null
  gruppeName: string
  onClose:    () => void
  onSave:     (input: ModifikatorErstellen | ModifikatorAktualisieren) => void
  loading:    boolean
}) {
  const [name,          setName]          = useState('')
  const [aufschlagStr,  setAufschlagStr]  = useState('0.00')
  const [lagerstandStr, setLagerstandStr] = useState('')

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? '')
      setAufschlagStr(editing ? (editing.aufschlagCent / 100).toFixed(2) : '0.00')
      setLagerstandStr(editing?.lagerstandMenge?.toString() ?? '')
    }
  }, [open, editing])

  const handleSave = () => {
    if (!name.trim()) return
    const aufschlagCent   = Math.round(parseFloat(aufschlagStr.replace(',', '.') || '0') * 100)
    const lagerstandMenge = lagerstandStr.trim() === '' ? null : parseInt(lagerstandStr, 10)
    onSave({
      name: name.trim(),
      aufschlagCent,
      lagerstandMenge,
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Option bearbeiten` : `Option zu „${gruppeName}"`}
    >
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-ink mb-1">Bezeichnung</label>
          <Input
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="z. B. Groß, Extra scharf, Ohne Zwiebeln…"
            autoFocus
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-ink mb-1">
            Preisaufschlag <span className="text-ink-subtle font-normal">(0 = kostenlos, negativ = Rabatt)</span>
          </label>
          <div className="flex items-center gap-1.5">
            {/* ±: Handy-Zahlentastaturen haben kein Minus */}
            <button
              type="button"
              onClick={() => setAufschlagStr(p => p.startsWith('-') ? p.slice(1) : `-${p}`)}
              title="Vorzeichen wechseln (negativ = Rabatt)"
              className={`shrink-0 w-9 rounded-md border py-2 text-sm font-bold transition ${
                aufschlagStr.startsWith('-')
                  ? 'border-green-500 bg-green-50 text-green-700'
                  : 'border-line-strong text-ink-muted hover:border-brand-400'
              }`}
            >
              ±
            </button>
            <div className="relative flex-1">
              <Input
                type="number"
                step="0.10"
                value={aufschlagStr}
                onChange={e => setAufschlagStr(e.target.value)}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle text-sm pointer-events-none">€</span>
            </div>
          </div>
          {aufschlagStr && parseFloat(aufschlagStr.replace(',', '.')) !== 0 && (
            <p className="text-xs text-ink-muted mt-1">
              → {parseFloat(aufschlagStr.replace(',', '.')) > 0 ? '+' : ''}
              {aufschlagLabel(Math.round(parseFloat(aufschlagStr.replace(',', '.') || '0') * 100))}
            </p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-ink mb-1">
            Lagerstand <span className="text-ink-subtle font-normal">(leer = kein Countdown)</span>
          </label>
          <Input
            type="number"
            min={0}
            value={lagerstandStr}
            onChange={e => setLagerstandStr(e.target.value)}
            placeholder="z. B. 20"
          />
          <p className="text-xs text-ink-subtle mt-1">
            Bei 0 wird die Option als „Ausverkauft" angezeigt und kann nicht gewählt werden.
          </p>
        </div>

        <div className="flex gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} className="flex-1">Abbrechen</Button>
          <Button onClick={handleSave} disabled={!name.trim()} loading={loading} className="flex-1">
            {editing ? 'Speichern' : 'Option hinzufügen'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Lagerstand-Modal (schnelles Setzen)
// ---------------------------------------------------------------------------

function LagerstandModal({
  mod, onClose, onSave, loading,
}: {
  mod:     Modifikator
  onClose: () => void
  onSave:  (menge: number | null) => void
  loading: boolean
}) {
  const [wert, setWert] = useState(mod.lagerstandMenge?.toString() ?? '')

  return (
    <Modal open={true} onClose={onClose} title={`Lagerstand: ${mod.name}`} size="sm">
      <div className="space-y-4">
        <Input
          type="number"
          min={0}
          value={wert}
          onChange={e => setWert(e.target.value)}
          placeholder="Menge eingeben…"
          autoFocus
        />
        <p className="text-xs text-ink-subtle">Leer lassen um den Lagerstand-Countdown zu deaktivieren.</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">Abbrechen</Button>
          <Button
            onClick={() => onSave(wert.trim() === '' ? null : parseInt(wert, 10))}
            loading={loading}
            className="flex-1"
          >
            Speichern
          </Button>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Artikel-Zuweisung-Modal
// ---------------------------------------------------------------------------

function ArtikelZuweisungModal({
  gruppe, alleArtikel, zuweisungen, onClose,
}: {
  gruppe:      ModifikatorGruppe
  alleArtikel: Artikel[]
  zuweisungen: { artikelId: string; gruppeId: string }[]
  onClose:     () => void
}) {
  const qc = useQueryClient()
  const [suche, setSuche] = useState('')

  // Für jede Artikel: ist die Gruppe bereits zugewiesen?
  const [auswahl, setAuswahl] = useState<Set<string>>(() => {
    return new Set(
      zuweisungen.filter(z => z.gruppeId === gruppe.id).map(z => z.artikelId)
    )
  })

  const speichernMutation = useMutation({
    mutationFn: async () => {
      // Für jeden Artikel: setze seine Gruppen (add/remove diese Gruppe)
      // Effizienter: wir rufen für jeden geänderten Artikel die API auf.
      const vorher = new Set(
        zuweisungen.filter(z => z.gruppeId === gruppe.id).map(z => z.artikelId)
      )
      const zuFügen   = [...auswahl].filter(id => !vorher.has(id))
      const zuEntfernen = [...vorher].filter(id => !auswahl.has(id))

      const aufgaben = [
        ...zuFügen.map(async (artikelId) => {
          const aktuelleGruppen = await modifikatorApi.getGruppenFuerArtikel(artikelId)
          const aktuelleIds = aktuelleGruppen.map(g => g.id)
          if (!aktuelleIds.includes(gruppe.id)) {
            await modifikatorApi.setzeGruppenFuerArtikel(artikelId, {
              gruppenIds: [...aktuelleIds, gruppe.id],
            })
          }
        }),
        ...zuEntfernen.map(async (artikelId) => {
          const aktuelleGruppen = await modifikatorApi.getGruppenFuerArtikel(artikelId)
          const neueIds = aktuelleGruppen.map(g => g.id).filter(id => id !== gruppe.id)
          await modifikatorApi.setzeGruppenFuerArtikel(artikelId, { gruppenIds: neueIds })
        }),
      ]
      await Promise.all(aufgaben)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['artikel-modifikator-gruppen'] })
      onClose()
    },
  })

  const aktiveArtikel = alleArtikel
    .filter(a => a.aktiv)
    .filter(a => !suche || a.bezeichnung.toLowerCase().includes(suche.toLowerCase()))

  return (
    <Modal
      open={true}
      onClose={onClose}
      title={`Artikel für „${gruppe.name}"`}
      size="lg"
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">
          Wähle die Artikel, bei denen diese Optionsgruppe angeboten werden soll.
        </p>

        <Input
          value={suche}
          onChange={e => setSuche(e.target.value)}
          placeholder="Artikel suchen…"
        />

        <div className="max-h-80 overflow-y-auto rounded-lg border border-line divide-y divide-line">
          {aktiveArtikel.length === 0 ? (
            <p className="text-sm text-ink-subtle p-4 text-center">Keine Artikel gefunden.</p>
          ) : (
            aktiveArtikel.map(a => {
              const ist = auswahl.has(a.id)
              return (
                <label
                  key={a.id}
                  className="flex items-center gap-3 px-4 py-2.5 cursor-pointer hover:bg-panel-2"
                >
                  <input
                    type="checkbox"
                    checked={ist}
                    onChange={() => {
                      setAuswahl(prev => {
                        const next = new Set(prev)
                        ist ? next.delete(a.id) : next.add(a.id)
                        return next
                      })
                    }}
                    className="rounded border-line-strong text-brand-600 focus:ring-brand-500"
                  />
                  <span className="text-sm text-ink">{a.bezeichnung}</span>
                  <span className="ml-auto text-xs text-ink-subtle font-mono">
                    {formatPreis(a.preisBruttoCent)}
                  </span>
                </label>
              )
            })
          )}
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-sm text-ink-muted">{auswahl.size} Artikel gewählt</span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>Abbrechen</Button>
            <Button onClick={() => speichernMutation.mutate()} loading={speichernMutation.isPending}>
              Speichern
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Leerer Zustand
// ---------------------------------------------------------------------------

function LeereZustand({ onNeu }: { onNeu: () => void }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center p-8">
      <div className="w-16 h-16 rounded-2xl bg-panel-2 flex items-center justify-center text-3xl">
        ⚙️
      </div>
      <div>
        <h2 className="text-base font-semibold text-ink">Noch keine Optionen-Gruppen</h2>
        <p className="text-sm text-ink-muted mt-1 max-w-sm">
          Erstelle Gruppen wie „Größe", „Sauce" oder „Extras" und weise sie Artikeln zu.
          Der Gast sieht sie dann beim Hinzufügen zum Bon.
        </p>
      </div>
      <Button onClick={onNeu}>Erste Gruppe erstellen</Button>
    </div>
  )
}
