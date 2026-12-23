import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  KATEGORIE_FARBE_LABELS,
  MWST_LABELS,
  allergeneAnzeige,
  allergeneBeschreibung,
  type Artikel,
  type ArtikelInput,
  type Kategorie,
  type KategorieInput,
  type ModifikatorGruppe,
  type ModifikatorGruppeErstellen,
  type ModifikatorErstellen,
} from '@kassa/shared'
import { artikelApi, kategorieApi, modifikatorApi, bonierdruckerApi, lieferantApi, spracheApi } from '../lib/api'
import { getAuth, hasBerechtigung, hasModul } from '../lib/auth'
import { getKasseIdentity } from '../lib/kasse'
import { formatPreis } from '../lib/format'
import { Modal } from '../components/ui/Modal'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Schalter } from '../components/ui/Schalter'
import { ArtikelFormular } from '../components/ArtikelFormular'
import { SynonymeModal, SYNONYME_QUERY_KEY } from '../components/SynonymeModal'
import { KategorieFormular } from '../components/KategorieFormular'
import { ArtikelImportModal } from '../components/ArtikelImportModal'
import { LayoutImportModal } from '../components/LayoutImportModal'
import { LayoutExportModal } from '../components/LayoutExportModal'
import { exportArtikelVorlage } from '../lib/artikel-excel'
import { artikelUpdateAusInput } from '../lib/artikel-update'
import {
  filtereArtikel,
  naechsteSortierung,
  sortiereArtikel,
  STANDARD_SORTIERUNG,
  type ArtikelSortSpalte,
  type ArtikelSortierung,
  type WarengruppenFilter,
} from '../lib/artikel-liste'

export function ArtikelPage() {
  const identity = getKasseIdentity()!
  const queryClient = useQueryClient()

  // ---------------------------------------------------------------------------
  // Artikel-State
  // ---------------------------------------------------------------------------
  const [modalOpen, setModalOpen]   = useState(false)
  const [editing, setEditing]       = useState<Artikel | null>(null)
  const [nurAktive, setNurAktive]   = useState(true)
  const [sortierung, setSortierung] = useState<ArtikelSortierung>(STANDARD_SORTIERUNG)
  const [wgFilter, setWgFilter]     = useState<WarengruppenFilter>('alle')
  const [suche, setSuche]           = useState('')
  const [listenFehler, setListenFehler] = useState<string | null>(null)
  const [mutationError, setError]   = useState<string | null>(null)

  // ---------------------------------------------------------------------------
  // Kategorie-State
  // ---------------------------------------------------------------------------
  const [katModalOpen, setKatModalOpen]   = useState(false)
  const [editingKat, setEditingKat]       = useState<Kategorie | null>(null)
  const [katMutationError, setKatError]   = useState<string | null>(null)
  const [katPanelOffen, setKatPanelOffen] = useState(false)

  // ---------------------------------------------------------------------------
  // Modifikator-Gruppen-State
  // ---------------------------------------------------------------------------
  const [modPanelOffen, setModPanelOffen]         = useState(false)
  const [modGruppeModalOpen, setModGruppeModalOpen] = useState(false)
  const [editingModGruppe, setEditingModGruppe]   = useState<ModifikatorGruppe | null>(null)
  const [modGruppeError, setModGruppeError]       = useState<string | null>(null)
  const [modModalOpen, setModModalOpen]           = useState(false)
  const [modZielGruppeId, setModZielGruppeId]     = useState<string | null>(null)
  const [modError, setModError]                   = useState<string | null>(null)
  /** Artikel, für den gerade die Gruppen-Zuweisung bearbeitet wird */
  const [zuweisungArtikelId, setZuweisungArtikelId] = useState<string | null>(null)
  /** Sprachbestellung (Modul): Artikel, dessen Synonyme gerade bearbeitet werden */
  const [synonymArtikelId, setSynonymArtikelId] = useState<string | null>(null)
  const spracheAn = hasModul('sprache') && hasBerechtigung('artikel.verwalten')
  // Nur laden, wenn das Modul an ist — Betriebe ohne Modul fragen nichts zusätzlich ab
  const synonymeQuery = useQuery({
    queryKey: [SYNONYME_QUERY_KEY, 'liste'],
    queryFn:  () => spracheApi.synonyme(),
    enabled:  spracheAn,
    retry:    false,
  })
  const synonymAnzahl = useMemo(
    () => new Map((synonymeQuery.data ?? []).map(s => [s.artikelId, s.synonyme.length] as const)),
    [synonymeQuery.data],
  )
  /** Import-Modal */
  const [importModalOpen, setImportModalOpen] = useState(false)
  /** Layout-Import-Modal (Gruppenbaum, Raster, Farben, Favoriten aus JSON) */
  const [layoutImportOpen, setLayoutImportOpen] = useState(false)
  /** Layout-Export-Modal (Warengruppen samt Artikeln als JSON für eine andere Kassa) */
  const [layoutExportOpen, setLayoutExportOpen] = useState(false)

  /** Modifikator, dessen Lagerstand gerade gesetzt wird */
  const [bestandModal, setBestandModal] = useState<{
    modId:   string
    name:    string
    current: number | null
  } | null>(null)

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------
  const list = useQuery({
    queryKey: ['artikel', identity.mandantId, nurAktive],
    queryFn:  () => artikelApi.list(identity.mandantId, nurAktive),
  })

  // Stammdatenpflege: auch deaktivierte Warengruppen (ausgegraut, reaktivierbar).
  // Eigener Key — ['kategorien'] ist überall sonst „nur aktive" (Kasse, Tisch, Auswahlfelder).
  const katList = useQuery({
    queryKey: ['kategorien', 'alle'],
    queryFn:  () => kategorieApi.list(false),
  })
  // Für den Excel-Import zählen nur aktive Warengruppen (Zuordnung, Auswahl, Neuanlage)
  const aktiveKategorien = useMemo(() => (katList.data ?? []).filter(k => k.aktiv), [katList.data])

  const modGruppenQuery = useQuery({
    queryKey: ['modifikator-gruppen'],
    queryFn:  () => modifikatorApi.listeGruppen(),
  })

  const bonierdruckerQuery = useQuery({
    queryKey: ['bonierdrucker'],
    queryFn:  bonierdruckerApi.list,
  })

  const lieferantenQuery = useQuery({
    queryKey: ['lieferanten'],
    queryFn:  lieferantApi.list,
  })

  const invalidateArtikel = () =>
    queryClient.invalidateQueries({ queryKey: ['artikel', identity.mandantId] })

  // ---------------------------------------------------------------------------
  // Sortierung: Artikel nach Warengruppe + Reihenfolge, Verschieben per ↑/↓
  // ---------------------------------------------------------------------------
  // Kassen-Reihenfolge (Grundlage für ↑/↓, unabhängig von Spaltensortierung + Filter)
  const artikelSortiert = useMemo(
    () => sortiereArtikel(list.data ?? [], katList.data ?? [], STANDARD_SORTIERUNG),
    [list.data, katList.data],
  )

  // Angezeigte Liste: gefiltert + nach der gewählten Spalte sortiert
  const artikelAnzeige = useMemo(
    () => sortiereArtikel(filtereArtikel(list.data ?? [], wgFilter, suche), katList.data ?? [], sortierung),
    [list.data, katList.data, wgFilter, suche, sortierung],
  )
  const standardSortiert = sortierung.spalte === 'standard'

  // Position jedes Artikels innerhalb seiner Warengruppe (für ↑/↓-Grenzen)
  const katPos = useMemo(() => {
    const perKat = new Map<string, Artikel[]>()
    for (const a of artikelSortiert) {
      const key = a.kategorieId ?? '__none__'
      const list = perKat.get(key) ?? []
      list.push(a); perKat.set(key, list)
    }
    const m = new Map<string, { idx: number; anzahl: number }>()
    for (const gruppe of perKat.values()) gruppe.forEach((a, i) => m.set(a.id, { idx: i, anzahl: gruppe.length }))
    return m
  }, [artikelSortiert])

  const reihenfolgeMut = useMutation({
    mutationFn: (eintraege: { id: string; reihenfolge: number }[]) => artikelApi.updateReihenfolge(eintraege),
    onSuccess: () => invalidateArtikel(),
  })

  const verschiebeArtikel = (a: Artikel, dir: -1 | 1) => {
    const kat = artikelSortiert.filter(x => x.kategorieId === a.kategorieId)
    const idx = kat.findIndex(x => x.id === a.id)
    const j = idx + dir
    if (j < 0 || j >= kat.length) return
    const reordered = [...kat]
    const tmp = reordered[idx]!
    reordered[idx] = reordered[j]!
    reordered[j] = tmp
    reihenfolgeMut.mutate(reordered.map((x, i) => ({ id: x.id, reihenfolge: i })))
  }

  const invalidateKategorien = () =>
    queryClient.invalidateQueries({ queryKey: ['kategorien'] })

  const invalidateModGruppen = () =>
    queryClient.invalidateQueries({ queryKey: ['modifikator-gruppen'] })

  // ---------------------------------------------------------------------------
  // Artikel-Mutationen
  // ---------------------------------------------------------------------------
  const create = useMutation({
    mutationFn: artikelApi.create,
    onSuccess: () => { setModalOpen(false); setEditing(null); setError(null); invalidateArtikel() },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  })

  const update = useMutation({
    // Das Formular schickt ALLE seine Felder mit (lib/artikel-update) — früher fehlten Farbe, Lieferant,
    // Mindestbestand, Rohstoff-Flag, Bonierbon-Option, Seriennummern und Rezept: sie gingen beim Bearbeiten verloren
    mutationFn: ({ id, input }: { id: string; input: ArtikelInput }) =>
      artikelApi.update(id, artikelUpdateAusInput(input)),
    onSuccess: () => { setModalOpen(false); setEditing(null); setError(null); invalidateArtikel() },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  })

  const deaktiviere = useMutation({
    mutationFn: artikelApi.deaktiviere,
    onSuccess: () => invalidateArtikel(),
  })

  const reaktiviere = useMutation({
    mutationFn: (id: string) => artikelApi.update(id, { aktiv: true }),
    onSuccess: () => invalidateArtikel(),
  })

  const favoritMut = useMutation({
    mutationFn: ({ id, istFavorit }: { id: string; istFavorit: boolean }) =>
      artikelApi.update(id, { istFavorit }),
    onSuccess: () => invalidateArtikel(),
    onError: (err) => setListenFehler(`Favorit konnte nicht gespeichert werden: ${err instanceof Error ? err.message : String(err)}`),
    onMutate: () => setListenFehler(null),
  })

  const handleSubmit = (input: ArtikelInput) => {
    if (editing) {
      update.mutate({ id: editing.id, input })
    } else {
      create.mutate(input)
    }
  }

  // ---------------------------------------------------------------------------
  // Kategorie-Mutationen
  // ---------------------------------------------------------------------------
  const katCreate = useMutation({
    mutationFn: kategorieApi.create,
    onSuccess: () => { setKatModalOpen(false); setEditingKat(null); setKatError(null); invalidateKategorien() },
    onError: (err) => setKatError(err instanceof Error ? err.message : String(err)),
  })

  const katUpdate = useMutation({
    mutationFn: ({ id, input }: { id: string; input: KategorieInput }) =>
      kategorieApi.update(id, input),
    onSuccess: () => { setKatModalOpen(false); setEditingKat(null); setKatError(null); invalidateKategorien() },
    onError: (err) => setKatError(err instanceof Error ? err.message : String(err)),
  })

  const katDeaktiviere = useMutation({
    mutationFn: kategorieApi.deaktiviere,
    onSuccess: () => invalidateKategorien(),
  })

  const katReaktiviere = useMutation({
    mutationFn: (id: string) => kategorieApi.update(id, { aktiv: true }),
    onSuccess: () => invalidateKategorien(),
  })

  const handleKatSubmit = (input: KategorieInput) => {
    if (editingKat) {
      katUpdate.mutate({ id: editingKat.id, input })
    } else {
      katCreate.mutate(input)
    }
  }

  // ---------------------------------------------------------------------------
  // Modifikator-Gruppen-Mutationen
  // ---------------------------------------------------------------------------
  const modGruppeCreate = useMutation({
    mutationFn: (input: ModifikatorGruppeErstellen) => modifikatorApi.erstelleGruppe(input),
    onSuccess: () => {
      setModGruppeModalOpen(false); setEditingModGruppe(null)
      setModGruppeError(null); invalidateModGruppen()
      queryClient.invalidateQueries({ queryKey: ['artikel-modifikator-gruppen'] })
    },
    onError: (err) => setModGruppeError(err instanceof Error ? err.message : String(err)),
  })

  const modGruppeUpdate = useMutation({
    mutationFn: ({ id, input }: { id: string; input: ModifikatorGruppeErstellen }) =>
      modifikatorApi.aktualisiereGruppe(id, input),
    onSuccess: () => {
      setModGruppeModalOpen(false); setEditingModGruppe(null)
      setModGruppeError(null); invalidateModGruppen()
      queryClient.invalidateQueries({ queryKey: ['artikel-modifikator-gruppen'] })
    },
    onError: (err) => setModGruppeError(err instanceof Error ? err.message : String(err)),
  })

  const modGruppeLoeschen = useMutation({
    mutationFn: (id: string) => modifikatorApi.loescheGruppe(id),
    onSuccess: () => {
      invalidateModGruppen()
      queryClient.invalidateQueries({ queryKey: ['artikel-modifikator-gruppen'] })
    },
  })

  const modCreate = useMutation({
    mutationFn: ({ gruppeId, input }: { gruppeId: string; input: ModifikatorErstellen }) =>
      modifikatorApi.erstelleModifikator(gruppeId, input),
    onSuccess: () => {
      setModModalOpen(false); setModZielGruppeId(null)
      setModError(null); invalidateModGruppen()
    },
    onError: (err) => setModError(err instanceof Error ? err.message : String(err)),
  })

  const modLoeschen = useMutation({
    mutationFn: (id: string) => modifikatorApi.loescheModifikator(id),
    onSuccess: () => invalidateModGruppen(),
  })

  const modBestandUpdate = useMutation({
    mutationFn: ({ id, lagerstandMenge }: { id: string; lagerstandMenge: number | null }) =>
      modifikatorApi.aktualisiereModifikator(id, { lagerstandMenge }),
    onSuccess: () => { setBestandModal(null); invalidateModGruppen() },
  })

  // ---------------------------------------------------------------------------
  // Hilfsfunktionen
  // ---------------------------------------------------------------------------
  const openNew = () => { setEditing(null); setError(null); setModalOpen(true) }
  const openEdit = (a: Artikel) => { setEditing(a); setError(null); setModalOpen(true) }

  const openNewKat = () => { setEditingKat(null); setKatError(null); setKatModalOpen(true) }
  const openEditKat = (k: Kategorie) => { setEditingKat(k); setKatError(null); setKatModalOpen(true) }

  // Kategorie-Name für eine ID
  // Name; bei Namensgleichheit (z. B. drei „Alkoholfrei") der volle Pfad
  const anzeigeName = useMemo(() => kategorieAnzeigeNamen(katList.data ?? []), [katList.data])
  const katNameFuerId = (id: string | null) => {
    if (!id) return null
    return anzeigeName(id) || null
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:py-8 space-y-8">
      {/* ------------------------------------------------------------------ */}
      {/* Artikel-Bereich                                                     */}
      {/* ------------------------------------------------------------------ */}
      <div>
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-ink">Artikel</h1>
            <p className="mt-1 text-sm text-ink-muted">
              Artikelstamm verwalten — Bezeichnung, Preis, MwSt-Satz, Kategorie
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => { void exportArtikelVorlage(undefined, katList.data ?? []) }}
              title="Leere Excel-Vorlage herunterladen (mit Dropdowns für Kategorie, MwSt & Station)"
            >
              Vorlage
            </Button>
            <Button
              variant="secondary"
              onClick={() => { void exportArtikelVorlage(list.data ?? [], katList.data ?? []) }}
              title="Alle Artikel als Excel exportieren"
            >
              Exportieren
            </Button>
            <Button
              variant="secondary"
              onClick={() => setImportModalOpen(true)}
            >
              Importieren
            </Button>
            <Button
              variant="secondary"
              onClick={() => setLayoutImportOpen(true)}
              title="Gruppenbaum, Artikelanordnung, Farben und Favoriten aus einer Layout-Datei (JSON) übernehmen"
            >
              Layout importieren (JSON)
            </Button>
            {/* Wie der Import nur für Admins (der Server verlangt es ebenso) */}
            {getAuth()?.user.rolle === 'admin' && (
              <Button
                variant="secondary"
                onClick={() => setLayoutExportOpen(true)}
                title="Warengruppen samt Artikeln, Farben, Raster-Plätzen und Optionen in eine Layout-Datei (JSON) schreiben — zum Import in einer anderen Kassa"
              >
                Layout exportieren (JSON)
              </Button>
            )}
            <Button onClick={openNew}>+ Neuer Artikel</Button>
          </div>
        </div>

        {/* Filter */}
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <input
            type="search"
            value={suche}
            onChange={(e) => setSuche(e.target.value)}
            placeholder="Suchen (Bezeichnung, Nummer, EAN)…"
            aria-label="Artikel suchen"
            className="w-56 rounded-md border border-line-strong bg-panel px-3 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <select
            value={wgFilter}
            onChange={(e) => setWgFilter(e.target.value)}
            aria-label="Nach Warengruppe filtern"
            className="max-w-full rounded-md border border-line-strong bg-panel px-3 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="alle">Alle Warengruppen</option>
            {baumFlach(katList.data ?? []).map(({ kategorie: k }) => (
              <option key={k.id} value={k.id}>{kategoriePfad(katList.data ?? [], k.id)}{k.aktiv ? '' : ' (deaktiviert)'}</option>
            ))}
            <option value="ohne">— ohne Warengruppe —</option>
          </select>
          <label className="inline-flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              className="rounded border-line-strong text-brand-500 focus:ring-brand-500"
              checked={nurAktive}
              onChange={(e) => setNurAktive(e.target.checked)}
            />
            Nur aktive Artikel anzeigen
          </label>
          {(!standardSortiert || wgFilter !== 'alle' || suche) && (
            <button
              type="button"
              onClick={() => { setSortierung(STANDARD_SORTIERUNG); setWgFilter('alle'); setSuche('') }}
              className="text-xs text-brand-600 hover:underline"
            >
              Zurücksetzen
            </button>
          )}
        </div>

        {listenFehler && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{listenFehler}</div>
        )}

        {/* Liste */}
        <div className="rounded-lg bg-panel shadow-sm border border-line overflow-x-auto">
          {list.isLoading ? (
            <div className="p-8 text-center text-sm text-ink-muted">Wird geladen…</div>
          ) : list.isError ? (
            <div className="p-8 text-center text-sm text-red-600">
              Fehler: {list.error instanceof Error ? list.error.message : 'Unbekannt'}
            </div>
          ) : list.data && list.data.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-ink-muted">Noch keine Artikel angelegt.</p>
              <Button className="mt-4" onClick={openNew}>Ersten Artikel anlegen</Button>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <SortKopf spalte="standard" sort={sortierung} onSort={setSortierung} className="px-2 text-center"
                    title="Kassen-Reihenfolge (Warengruppe, dann Position) — nur hier per ↑/↓ verschiebbar">Sort.</SortKopf>
                  <SortKopf spalte="bezeichnung" sort={sortierung} onSort={setSortierung}>Bezeichnung</SortKopf>
                  <SortKopf spalte="kategorie" sort={sortierung} onSort={setSortierung}>Kategorie</SortKopf>
                  <SortKopf spalte="nummer" sort={sortierung} onSort={setSortierung}>Nummer</SortKopf>
                  <SortKopf spalte="ean" sort={sortierung} onSort={setSortierung}>EAN</SortKopf>
                  <SortKopf spalte="mwst" sort={sortierung} onSort={setSortierung}>MwSt</SortKopf>
                  <SortKopf spalte="preis" sort={sortierung} onSort={setSortierung} className="px-4 text-right">Preis</SortKopf>
                  <SortKopf spalte="bestand" sort={sortierung} onSort={setSortierung} className="px-4 text-right">Bestand</SortKopf>
                  <SortKopf spalte="favorit" sort={sortierung} onSort={setSortierung} className="px-4 text-center"
                    title="Favoriten erscheinen im Favoriten-Reiter der Kasse">Favorit</SortKopf>
                  <SortKopf spalte="status" sort={sortierung} onSort={setSortierung}>Status</SortKopf>
                  <th className="px-4 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {artikelAnzeige.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-6 text-center text-sm text-ink-muted">
                      Keine Artikel für diesen Filter.
                    </td>
                  </tr>
                )}
                {artikelAnzeige.map((a) => {
                  const pos = katPos.get(a.id) ?? { idx: 0, anzahl: 1 }
                  const verschiebeTitel = standardSortiert ? undefined : 'Verschieben nur in der Kassen-Reihenfolge (Spalte „Sort.“)'
                  return (
                  <tr key={a.id} className={a.aktiv ? '' : 'opacity-60'}>
                    <td className="px-2 py-2.5">
                      <div className="flex items-center justify-center gap-0.5">
                        <button type="button" aria-label="Nach oben" title={verschiebeTitel} disabled={!standardSortiert || pos.idx === 0 || reihenfolgeMut.isPending}
                          onClick={() => verschiebeArtikel(a, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded text-ink-muted hover:text-brand-600 hover:bg-panel-2 disabled:opacity-25 disabled:hover:bg-transparent">
                          <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor"><path d="M10 5l5 7H5l5-7Z" /></svg>
                        </button>
                        <button type="button" aria-label="Nach unten" title={verschiebeTitel} disabled={!standardSortiert || pos.idx === pos.anzahl - 1 || reihenfolgeMut.isPending}
                          onClick={() => verschiebeArtikel(a, 1)}
                          className="flex h-6 w-6 items-center justify-center rounded text-ink-muted hover:text-brand-600 hover:bg-panel-2 disabled:opacity-25 disabled:hover:bg-transparent">
                          <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor"><path d="M10 15l-5-7h10l-5 7Z" /></svg>
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-medium text-ink">
                      {a.bezeichnung}
                      {a.allergene && (
                        <span
                          data-testid="artikel-allergene"
                          title={allergeneBeschreibung(a.allergene)}
                          className="ml-2 inline-flex items-center rounded bg-amber-50 px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-amber-700"
                        >
                          Allergene: {allergeneAnzeige(a.allergene)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-ink-muted text-xs">
                      {katNameFuerId(a.kategorieId) ?? <span className="text-ink-subtle">—</span>}
                    </td>
                    <td className="px-4 py-2.5 text-ink-muted font-mono text-xs">
                      {a.artikelnummer ?? '—'}
                    </td>
                    <td className="px-4 py-2.5 text-ink-muted font-mono text-xs" data-testid="artikel-zeile-ean">
                      {a.ean ?? '—'}
                    </td>
                    <td className="px-4 py-2.5 text-ink-muted">{MWST_LABELS[a.mwstSatz]}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-ink">
                      {formatPreis(a.preisBruttoCent)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {a.lagerstandAktiv ? (
                        a.lagerstandMenge === 0 ? (
                          <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600">
                            Ausverkauft
                          </span>
                        ) : a.lagerstandMenge !== null ? (
                          <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs font-mono font-medium text-amber-700">
                            {a.lagerstandMenge}
                          </span>
                        ) : (
                          <span className="text-xs text-ink-subtle">∞</span>
                        )
                      ) : (
                        <span className="text-xs text-ink-subtle">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <Schalter
                        an={a.istFavorit}
                        label={`${a.bezeichnung} als Favorit`}
                        disabled={favoritMut.isPending && favoritMut.variables?.id === a.id}
                        onChange={(istFavorit) => favoritMut.mutate({ id: a.id, istFavorit })}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      {a.aktiv ? (
                        <span className="inline-flex items-center rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700">
                          aktiv
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-panel-2 px-2 py-0.5 text-xs font-medium text-ink-muted">
                          deaktiviert
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(a)}
                        className="text-xs text-brand-600 hover:underline mr-3"
                      >
                        Bearbeiten
                      </button>
                      <button
                        type="button"
                        onClick={() => setZuweisungArtikelId(a.id)}
                        className="text-xs text-purple-600 hover:underline mr-3"
                        title="Modifikator-Gruppen zuweisen"
                      >
                        Optionen
                      </button>
                      {spracheAn && (
                        <button
                          type="button"
                          data-testid={`artikel-sprache-${a.id}`}
                          onClick={() => setSynonymArtikelId(a.id)}
                          className="text-xs text-teal-600 hover:underline mr-3"
                          title="Namen, die Kellner sagen (Sprachbestellung)"
                        >
                          Sprache{synonymAnzahl.get(a.id) ? ` (${synonymAnzahl.get(a.id)})` : ''}
                        </button>
                      )}
                      {a.aktiv ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm(`„${a.bezeichnung}" wirklich deaktivieren?`)) {
                              deaktiviere.mutate(a.id)
                            }
                          }}
                          className="text-xs text-red-600 hover:underline"
                        >
                          Deaktivieren
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => reaktiviere.mutate(a.id)}
                          disabled={reaktiviere.isPending}
                          className="text-xs text-green-700 hover:underline disabled:opacity-50"
                        >
                          Reaktivieren
                        </button>
                      )}
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Kategorien-Bereich (aufklappbar)                                    */}
      {/* ------------------------------------------------------------------ */}
      <div className="rounded-lg bg-panel shadow-sm border border-line">
        <button
          type="button"
          onClick={() => setKatPanelOffen(o => !o)}
          className="w-full flex items-center justify-between px-4 py-3 text-left"
        >
          <div>
            <h2 className="text-base font-semibold text-ink">Kategorien</h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Artikel-Kategorien für Tab-Gruppierung in der Kassen-Ansicht
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-ink-subtle">
              {katList.data?.filter(k => k.aktiv).length ?? 0} aktiv
            </span>
            <svg
              className={`h-4 w-4 text-ink-subtle transition-transform ${katPanelOffen ? 'rotate-180' : ''}`}
              viewBox="0 0 20 20" fill="currentColor"
            >
              <path fillRule="evenodd" d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06z" clipRule="evenodd" />
            </svg>
          </div>
        </button>

        {katPanelOffen && (
          <div className="border-t border-line">
            <div className="px-4 py-3 flex justify-end">
              <Button onClick={openNewKat}>+ Neue Kategorie</Button>
            </div>

            {katList.isLoading ? (
              <div className="px-4 pb-4 text-sm text-ink-muted">Wird geladen…</div>
            ) : !katList.data || katList.data.length === 0 ? (
              <div className="px-4 pb-6 text-center">
                <p className="text-sm text-ink-muted">Noch keine Kategorien angelegt.</p>
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted">
                  <tr>
                    <th className="px-4 py-2 font-semibold">Name</th>
                    <th className="px-4 py-2 font-semibold">Farbe</th>
                    <th className="px-4 py-2 font-semibold">Reihenfolge</th>
                    <th className="px-4 py-2 font-semibold">Status</th>
                    <th className="px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {baumFlach(katList.data)
                    .map(({ kategorie: k, tiefe }) => (
                      <tr key={k.id} className={k.aktiv ? '' : 'opacity-60'} title={kategoriePfad(katList.data, k.id)}>
                        <td className="px-4 py-2.5 font-medium text-ink" style={{ paddingLeft: `${1 + tiefe * 1.25}rem` }}>
                          {tiefe > 0 && <span aria-hidden className="mr-1 text-ink-subtle">↳</span>}{k.name}
                        </td>
                        <td className="px-4 py-2.5">
                          <FarbChip farbe={k.farbe} />
                        </td>
                        <td className="px-4 py-2.5 text-ink-muted">{k.reihenfolge}</td>
                        <td className="px-4 py-2.5">
                          {k.aktiv ? (
                            <span className="inline-flex items-center rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700">
                              aktiv
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-panel-2 px-2 py-0.5 text-xs font-medium text-ink-muted">
                              deaktiviert
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditKat(k)}
                            className="text-xs text-brand-600 hover:underline mr-3"
                          >
                            Bearbeiten
                          </button>
                          {k.aktiv ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (confirm(`Kategorie „${k.name}" wirklich deaktivieren?`)) {
                                  katDeaktiviere.mutate(k.id)
                                }
                              }}
                              className="text-xs text-red-600 hover:underline"
                            >
                              Deaktivieren
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => katReaktiviere.mutate(k.id)}
                              disabled={katReaktiviere.isPending}
                              className="text-xs text-green-700 hover:underline disabled:opacity-50"
                            >
                              Reaktivieren
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Modifikator-Gruppen-Bereich (aufklappbar)                           */}
      {/* ------------------------------------------------------------------ */}
      <div className="rounded-lg bg-panel shadow-sm border border-line">
        <button
          type="button"
          onClick={() => setModPanelOffen(o => !o)}
          className="w-full flex items-center justify-between px-4 py-3 text-left"
        >
          <div>
            <h2 className="text-base font-semibold text-ink">Modifikator-Gruppen</h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Varianten und Extras — z. B. Größe, Sauce, Garpunkt
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-ink-subtle">
              {modGruppenQuery.data?.filter(g => g.aktiv).length ?? 0} aktiv
            </span>
            <svg
              className={`h-4 w-4 text-ink-subtle transition-transform ${modPanelOffen ? 'rotate-180' : ''}`}
              viewBox="0 0 20 20" fill="currentColor"
            >
              <path fillRule="evenodd" d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06z" clipRule="evenodd" />
            </svg>
          </div>
        </button>

        {modPanelOffen && (
          <div className="border-t border-line">
            <div className="px-4 py-3 flex justify-end">
              <Button onClick={() => { setEditingModGruppe(null); setModGruppeError(null); setModGruppeModalOpen(true) }}>
                + Neue Gruppe
              </Button>
            </div>

            {modGruppenQuery.isLoading ? (
              <div className="px-4 pb-4 text-sm text-ink-muted">Wird geladen…</div>
            ) : !modGruppenQuery.data || modGruppenQuery.data.length === 0 ? (
              <div className="px-4 pb-6 text-center">
                <p className="text-sm text-ink-muted">Noch keine Modifikator-Gruppen angelegt.</p>
              </div>
            ) : (
              <div className="divide-y divide-line pb-2">
                {modGruppenQuery.data
                  .sort((a, b) => a.reihenfolge - b.reihenfolge || a.name.localeCompare(b.name))
                  .map((gruppe) => (
                    <div key={gruppe.id} className={`px-4 py-3 ${gruppe.aktiv ? '' : 'opacity-60'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm text-ink">{gruppe.name}</span>
                          <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${
                            gruppe.typ === 'pflicht'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-panel-2 text-ink-muted'
                          }`}>
                            {gruppe.typ === 'pflicht' ? 'Pflicht' : 'Optional'}
                          </span>
                          {gruppe.maxAuswahl && (
                            <span className="text-xs text-ink-subtle">max. {gruppe.maxAuswahl}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setModZielGruppeId(gruppe.id)
                              setModError(null)
                              setModModalOpen(true)
                            }}
                            className="text-xs text-brand-600 hover:underline"
                          >
                            + Option
                          </button>
                          <button
                            type="button"
                            onClick={() => { setEditingModGruppe(gruppe); setModGruppeError(null); setModGruppeModalOpen(true) }}
                            className="text-xs text-ink-muted hover:underline"
                          >
                            Bearbeiten
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (confirm(`Gruppe „${gruppe.name}" und alle Optionen löschen?`)) {
                                modGruppeLoeschen.mutate(gruppe.id)
                              }
                            }}
                            className="text-xs text-red-600 hover:underline"
                          >
                            Löschen
                          </button>
                        </div>
                      </div>

                      {/* Optionen */}
                      {gruppe.modifikatoren.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {gruppe.modifikatoren
                            .sort((a, b) => a.reihenfolge - b.reihenfolge)
                            .map((m) => (
                              <span
                                key={m.id}
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${
                                  m.aktiv
                                    ? 'border-line bg-panel-2 text-ink'
                                    : 'border-line bg-panel-2 text-ink-subtle'
                                }`}
                              >
                                {m.name}
                                {m.aufschlagCent !== 0 && (
                                  <span className={`font-mono ${m.aufschlagCent > 0 ? 'text-orange-600' : 'text-green-600'}`}>
                                    {m.aufschlagCent > 0 ? '+' : ''}{(m.aufschlagCent / 100).toFixed(2)}
                                  </span>
                                )}
                                {/* Lagerstand pro Variante */}
                                <button
                                  type="button"
                                  title="Lagerstand setzen"
                                  onClick={() => setBestandModal({ modId: m.id, name: m.name, current: m.lagerstandMenge })}
                                  className={`rounded px-1 text-[10px] font-medium leading-none transition
                                    ${m.lagerstandMenge === null
                                      ? 'text-ink-subtle hover:text-blue-500'
                                      : m.lagerstandMenge === 0
                                      ? 'bg-red-100 text-red-600 hover:bg-red-200'
                                      : 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                                    }`}
                                >
                                  {m.lagerstandMenge === null ? '∞' : m.lagerstandMenge}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (confirm(`Option „${m.name}" löschen?`)) {
                                      modLoeschen.mutate(m.id)
                                    }
                                  }}
                                  className="text-ink-subtle hover:text-red-500 ml-0.5"
                                >×</button>
                              </span>
                            ))}
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Modals                                                               */}
      {/* ------------------------------------------------------------------ */}

      {/* Artikel-Modal */}
      <Modal
        open={modalOpen}
        onClose={() => { setModalOpen(false); setEditing(null); setError(null) }}
        title={editing ? 'Artikel bearbeiten' : 'Neuer Artikel'}
      >
        <ArtikelFormular
          mandantId={identity.mandantId}
          initial={editing}
          kategorien={katList.data}
          bonierdrucker={bonierdruckerQuery.data}
          lieferanten={lieferantenQuery.data}
          alleArtikel={list.data}
          onNeueKategorie={async (name) => {
            const neu = await kategorieApi.create({ name, farbe: 'grau', reihenfolge: katList.data?.length ?? 0, terminalSichtbar: false })
            invalidateKategorien()
            return neu
          }}
          onSubmit={handleSubmit}
          onCancel={() => { setModalOpen(false); setEditing(null); setError(null) }}
          loading={create.isPending || update.isPending}
          fehler={mutationError ?? undefined}
        />
      </Modal>

      {/* Kategorie-Modal */}
      <Modal
        open={katModalOpen}
        onClose={() => { setKatModalOpen(false); setEditingKat(null); setKatError(null) }}
        title={editingKat ? 'Kategorie bearbeiten' : 'Neue Kategorie'}
      >
        <KategorieFormular
          initial={editingKat}
          kategorien={katList.data}
          bonierdrucker={bonierdruckerQuery.data}
          onSubmit={handleKatSubmit}
          onCancel={() => { setKatModalOpen(false); setEditingKat(null); setKatError(null) }}
          loading={katCreate.isPending || katUpdate.isPending}
          fehler={katMutationError ?? undefined}
        />
      </Modal>

      {/* Modifikator-Gruppe Modal */}
      <Modal
        open={modGruppeModalOpen}
        onClose={() => { setModGruppeModalOpen(false); setEditingModGruppe(null); setModGruppeError(null) }}
        title={editingModGruppe ? 'Gruppe bearbeiten' : 'Neue Modifikator-Gruppe'}
      >
        <ModifikatorGruppeFormular
          initial={editingModGruppe}
          loading={modGruppeCreate.isPending || modGruppeUpdate.isPending}
          fehler={modGruppeError ?? undefined}
          onSubmit={(input) => {
            if (editingModGruppe) {
              modGruppeUpdate.mutate({ id: editingModGruppe.id, input })
            } else {
              modGruppeCreate.mutate(input)
            }
          }}
          onCancel={() => { setModGruppeModalOpen(false); setEditingModGruppe(null); setModGruppeError(null) }}
        />
      </Modal>

      {/* Modifikator (Option) Modal */}
      <Modal
        open={modModalOpen}
        onClose={() => { setModModalOpen(false); setModZielGruppeId(null); setModError(null) }}
        title="Neue Option"
      >
        <ModifikatorFormular
          loading={modCreate.isPending}
          fehler={modError ?? undefined}
          onSubmit={(input) => {
            if (modZielGruppeId) modCreate.mutate({ gruppeId: modZielGruppeId, input })
          }}
          onCancel={() => { setModModalOpen(false); setModZielGruppeId(null); setModError(null) }}
        />
      </Modal>

      {/* Excel-Import Modal */}
      <ArtikelImportModal
        open={importModalOpen}
        // Nur aktive: der Name einer deaktivierten Warengruppe legt (wie bisher) eine neue an
        kategorien={aktiveKategorien}
        mandantId={identity.mandantId}
        onClose={() => { setImportModalOpen(false); invalidateArtikel() }}
      />

      {/* Layout-Import Modal */}
      <LayoutImportModal
        open={layoutImportOpen}
        onClose={() => setLayoutImportOpen(false)}
      />

      {/* Layout-Export Modal: Warengruppen samt Artikeln für eine andere Kassa */}
      <LayoutExportModal
        open={layoutExportOpen}
        onClose={() => setLayoutExportOpen(false)}
        kategorien={aktiveKategorien}
        artikel={list.data ?? []}
      />

      {/* Artikel-Gruppen-Zuweisung Modal */}
      {zuweisungArtikelId && (
        <ArtikelGruppenZuweisungModal
          artikelId={zuweisungArtikelId}
          artikelName={list.data?.find(a => a.id === zuweisungArtikelId)?.bezeichnung ?? ''}
          alleGruppen={modGruppenQuery.data ?? []}
          onClose={() => setZuweisungArtikelId(null)}
        />
      )}

      {/* Sprachbestellung: Synonyme eines Artikels */}
      {synonymArtikelId && (
        <SynonymeModal
          artikelId={synonymArtikelId}
          artikelName={list.data?.find(a => a.id === synonymArtikelId)?.bezeichnung ?? ''}
          onClose={() => setSynonymArtikelId(null)}
        />
      )}

      {/* Lagerstand-Modal für Modifikator-Varianten */}
      {bestandModal && (
        <BestandSetzenModal
          modId={bestandModal.modId}
          name={bestandModal.name}
          current={bestandModal.current}
          loading={modBestandUpdate.isPending}
          onSubmit={(id, menge) => modBestandUpdate.mutate({ id, lagerstandMenge: menge })}
          onClose={() => setBestandModal(null)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Modifikator-Gruppe Formular
// ---------------------------------------------------------------------------

function ModifikatorGruppeFormular({
  initial, loading, fehler, onSubmit, onCancel,
}: {
  initial?: ModifikatorGruppe | null
  loading:  boolean
  fehler?:  string | undefined
  onSubmit: (input: ModifikatorGruppeErstellen) => void
  onCancel: () => void
}) {
  const [name, setName]               = useState(initial?.name ?? '')
  const [typ, setTyp]                 = useState<'pflicht' | 'optional'>(initial?.typ ?? 'optional')
  const [maxAuswahl, setMaxAuswahl]   = useState<string>(
    initial?.maxAuswahl != null ? String(initial.maxAuswahl) : '',
  )

  useEffect(() => {
    setName(initial?.name ?? '')
    setTyp(initial?.typ ?? 'optional')
    setMaxAuswahl(initial?.maxAuswahl != null ? String(initial.maxAuswahl) : '')
  }, [initial])

  const submit = () => {
    if (!name.trim()) return
    const max = maxAuswahl.trim() ? parseInt(maxAuswahl, 10) : null
    onSubmit({ name: name.trim(), typ, maxAuswahl: max, reihenfolge: initial?.reihenfolge ?? 0 })
  }

  return (
    <div className="space-y-4">
      <label className="block">
        <span className="text-sm font-medium text-ink">Name</span>
        <Input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="z. B. Größe, Sauce, Extras …"
          className="mt-1"
        />
      </label>

      <fieldset>
        <legend className="text-sm font-medium text-ink mb-1.5">Typ</legend>
        <div className="flex gap-4">
          {(['optional', 'pflicht'] as const).map((t) => (
            <label key={t} className="inline-flex items-center gap-1.5 text-sm cursor-pointer">
              <input
                type="radio"
                value={t}
                checked={typ === t}
                onChange={() => setTyp(t)}
                className="text-brand-600 focus:ring-brand-500"
              />
              <span>{t === 'optional' ? 'Optional' : 'Pflicht (mind. 1)'}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="block">
        <span className="text-sm font-medium text-ink">Max. Auswahl</span>
        <Input
          inputMode="numeric"
          value={maxAuswahl}
          onChange={(e) => setMaxAuswahl(e.target.value.replace(/[^0-9]/g, ''))}
          placeholder="Leer = unbegrenzt"
          className="mt-1 w-40"
        />
        <p className="mt-0.5 text-xs text-ink-subtle">Leer = unbegrenzt viele Optionen wählbar</p>
      </label>

      {fehler && (
        <div className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">{fehler}</div>
      )}
      <div className="flex gap-2 pt-1">
        <Button variant="secondary" onClick={onCancel} className="flex-1">Abbrechen</Button>
        <Button onClick={submit} loading={loading} className="flex-1" disabled={!name.trim()}>
          {initial ? 'Speichern' : 'Erstellen'}
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Modifikator (Option) Formular
// ---------------------------------------------------------------------------

function ModifikatorFormular({
  loading, fehler, onSubmit, onCancel,
}: {
  loading:  boolean
  fehler?:  string | undefined
  onSubmit: (input: ModifikatorErstellen) => void
  onCancel: () => void
}) {
  const [name, setName]               = useState('')
  const [aufschlagStr, setAufschlag]  = useState('0')
  const [lsStr, setLsStr]             = useState('')   // leerstring = kein Countdown

  const submit = () => {
    if (!name.trim()) return
    const cents  = Math.round(parseFloat(aufschlagStr.replace(',', '.') || '0') * 100)
    const lsMenge = lsStr.trim() !== '' ? parseInt(lsStr.trim(), 10) : null
    onSubmit({
      name: name.trim(),
      aufschlagCent: isNaN(cents) ? 0 : cents,
      reihenfolge: 0,
      lagerstandMenge: lsMenge,
    })
  }

  return (
    <div className="space-y-4">
      <label className="block">
        <span className="text-sm font-medium text-ink">Bezeichnung</span>
        <Input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="z. B. Groß, Ketchup, Medium …"
          className="mt-1"
        />
      </label>

      <label className="block">
        <span className="text-sm font-medium text-ink">Aufschlag (€)</span>
        <Input
          inputMode="decimal"
          value={aufschlagStr}
          onChange={(e) => setAufschlag(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="0.00"
          className="mt-1 w-32"
        />
        <p className="mt-0.5 text-xs text-ink-subtle">
          Positiv = Aufpreis, Negativ = Rabatt, 0 = gratis
        </p>
      </label>

      <label className="block">
        <span className="text-sm font-medium text-ink">Anfangsbestand</span>
        <Input
          type="number"
          min="0"
          step="1"
          value={lsStr}
          onChange={(e) => setLsStr(e.target.value)}
          placeholder="Leer = unbegrenzt"
          className="mt-1 w-44"
        />
        <p className="mt-0.5 text-xs text-ink-subtle">
          Leer = kein Countdown, eine Zahl aktiviert den Lagerstand für diese Variante
        </p>
      </label>

      {fehler && (
        <div className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">{fehler}</div>
      )}
      <div className="flex gap-2 pt-1">
        <Button variant="secondary" onClick={onCancel} className="flex-1">Abbrechen</Button>
        <Button onClick={submit} loading={loading} className="flex-1" disabled={!name.trim()}>
          Hinzufügen
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Lagerstand-Modal für einzelne Modifikator-Varianten
// ---------------------------------------------------------------------------

function BestandSetzenModal({
  modId, name, current, loading, onSubmit, onClose,
}: {
  modId:    string
  name:     string
  current:  number | null
  loading:  boolean
  onSubmit: (id: string, menge: number | null) => void
  onClose:  () => void
}) {
  const [wertStr, setWertStr] = useState(current !== null ? String(current) : '')

  useEffect(() => {
    setWertStr(current !== null ? String(current) : '')
  }, [current])

  const submit = () => {
    const menge = wertStr.trim() === '' ? null : parseInt(wertStr.trim(), 10)
    if (menge !== null && (isNaN(menge) || menge < 0)) return
    onSubmit(modId, menge)
  }

  return (
    <Modal open onClose={onClose} title={`Lagerstand: ${name}`} size="sm">
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">
          Bestand für diese Variante setzen. Bei Erreichen von&nbsp;0 wird sie
          im Bestelldialog gesperrt.
        </p>
        <label className="block">
          <span className="text-sm font-medium text-ink">Aktueller Bestand</span>
          <Input
            autoFocus
            type="number"
            min="0"
            step="1"
            value={wertStr}
            onChange={(e) => setWertStr(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="Leer = kein Countdown"
            className="mt-1 w-52"
          />
          <p className="mt-0.5 text-xs text-ink-subtle">
            Leer = kein Countdown (unbegrenzt)
          </p>
        </label>
        <div className="flex gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} className="flex-1">Abbrechen</Button>
          <Button onClick={submit} loading={loading} className="flex-1">Speichern</Button>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Artikel-Gruppen-Zuweisung Modal
// ---------------------------------------------------------------------------

function ArtikelGruppenZuweisungModal({
  artikelId, artikelName, alleGruppen, onClose,
}: {
  artikelId:   string
  artikelName: string
  alleGruppen: ModifikatorGruppe[]
  onClose:     () => void
}) {
  const qc = useQueryClient()

  const zuweisungQuery = useQuery({
    queryKey: ['artikel-gruppen', artikelId],
    queryFn:  () => modifikatorApi.getGruppenFuerArtikel(artikelId),
  })

  const [gewählteIds, setGewählteIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (zuweisungQuery.data) {
      setGewählteIds(new Set(zuweisungQuery.data.map(g => g.id)))
    }
  }, [zuweisungQuery.data])

  const speichernMutation = useMutation({
    mutationFn: (gruppenIds: string[]) =>
      modifikatorApi.setzeGruppenFuerArtikel(artikelId, { gruppenIds }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['artikel-gruppen', artikelId] })
      qc.invalidateQueries({ queryKey: ['artikel-modifikator-gruppen'] })
      onClose()
    },
  })

  const aktiveGruppen = alleGruppen.filter(g => g.aktiv)

  // Inline-Editor: Optionen direkt für diesen Artikel anlegen (erzeugt im
  // Hintergrund eine Optionsgruppe + Optionen und weist sie sofort zu).
  const [neuOffen, setNeuOffen]       = useState(false)
  const [gruppenName, setGruppenName] = useState('Optionen')
  const [pflicht, setPflicht]         = useState(false)
  const [optionen, setOptionen]       = useState<{ name: string; aufschlag: string }[]>([{ name: '', aufschlag: '' }])
  const [inlineError, setInlineError] = useState<string | null>(null)

  const inlineAnlegen = useMutation({
    mutationFn: async () => {
      if (!gruppenName.trim()) throw new Error('Name der Optionen fehlt')
      const gueltige = optionen.filter(o => o.name.trim())
      if (gueltige.length === 0) throw new Error('Mindestens eine Option mit Namen angeben')
      const gruppe = await modifikatorApi.erstelleGruppe({
        name:        gruppenName.trim(),
        typ:         pflicht ? 'pflicht' : 'optional',
        maxAuswahl:  pflicht ? 1 : null,
        reihenfolge: 0,
      })
      let i = 0
      for (const o of gueltige) {
        const cent = Math.round((parseFloat((o.aufschlag || '0').replace(',', '.')) || 0) * 100)
        await modifikatorApi.erstelleModifikator(gruppe.id, { name: o.name.trim(), aufschlagCent: cent, reihenfolge: i++, lagerstandMenge: null })
      }
      await modifikatorApi.setzeGruppenFuerArtikel(artikelId, { gruppenIds: [...gewählteIds, gruppe.id] })
      return gruppe.id
    },
    onSuccess: (id) => {
      setInlineError(null)
      setGewählteIds(prev => new Set(prev).add(id))
      setGruppenName('Optionen'); setPflicht(false); setOptionen([{ name: '', aufschlag: '' }]); setNeuOffen(false)
      qc.invalidateQueries({ queryKey: ['modifikator-gruppen'] })
      qc.invalidateQueries({ queryKey: ['artikel-gruppen', artikelId] })
      qc.invalidateQueries({ queryKey: ['artikel-modifikator-gruppen'] })
    },
    onError: (e) => setInlineError(e instanceof Error ? e.message : String(e)),
  })

  const inlineEditor = (
    <div className="rounded-lg border border-brand-200 bg-brand-50/40 p-3">
      {!neuOffen ? (
        <button type="button" onClick={() => setNeuOffen(true)}
          className="text-sm font-medium text-brand-700 hover:underline">
          + Optionen für diesen Artikel anlegen
        </button>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <input value={gruppenName} onChange={e => setGruppenName(e.target.value)} placeholder="Bezeichnung (z. B. Beilage)"
              className="flex-1 rounded-md border border-line-strong px-2.5 py-1.5 text-sm" />
            <label className="inline-flex items-center gap-1.5 text-xs text-ink-muted whitespace-nowrap">
              <input type="checkbox" checked={pflicht} onChange={e => setPflicht(e.target.checked)}
                className="rounded border-line-strong text-brand-600" />
              Pflicht (1 Auswahl)
            </label>
          </div>
          <div className="space-y-1.5">
            {optionen.map((o, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input value={o.name} placeholder="Option (z. B. Pommes)"
                  onChange={e => setOptionen(prev => prev.map((x, i) => i === idx ? { ...x, name: e.target.value } : x))}
                  className="flex-1 rounded-md border border-line-strong px-2.5 py-1.5 text-sm" />
                <div className="flex items-center gap-1">
                  <span className="text-xs text-ink-subtle">+€</span>
                  <input value={o.aufschlag} inputMode="decimal" placeholder="0,00"
                    onChange={e => setOptionen(prev => prev.map((x, i) => i === idx ? { ...x, aufschlag: e.target.value.replace(/[^0-9.,]/g, '') } : x))}
                    className="w-16 rounded-md border border-line-strong px-2 py-1.5 text-sm text-right" />
                </div>
                <button type="button" onClick={() => setOptionen(prev => prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev)}
                  className="text-ink-subtle hover:text-red-500 px-1" aria-label="Option entfernen">×</button>
              </div>
            ))}
            <button type="button" onClick={() => setOptionen(prev => [...prev, { name: '', aufschlag: '' }])}
              className="text-xs text-brand-600 hover:underline">+ weitere Option</button>
          </div>
          {inlineError && <p className="text-xs text-red-600">{inlineError}</p>}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => { setNeuOffen(false); setInlineError(null) }} className="flex-1">Abbrechen</Button>
            <Button onClick={() => inlineAnlegen.mutate()} loading={inlineAnlegen.isPending} className="flex-1">Anlegen &amp; zuweisen</Button>
          </div>
        </div>
      )}
    </div>
  )

  return (
    <Modal
      open={true}
      onClose={onClose}
      title={`Optionen für „${artikelName}"`}
      size="md"
    >
      {zuweisungQuery.isLoading ? (
        <p className="text-sm text-ink-muted py-4">Wird geladen…</p>
      ) : (
        <div className="space-y-4">
          {inlineEditor}

          {aktiveGruppen.length === 0 ? (
            <p className="text-sm text-ink-muted">
              Noch keine Optionen angelegt — oben direkt welche für diesen Artikel erstellen.
            </p>
          ) : (
          <>
          <p className="text-sm text-ink-muted">
            Oder vorhandene Optionsgruppen für diesen Artikel aktivieren:
          </p>
          <div className="space-y-2">
            {aktiveGruppen.map((gruppe) => {
              const ist = gewählteIds.has(gruppe.id)
              return (
                <label
                  key={gruppe.id}
                  className="flex items-start gap-3 rounded-lg border border-line px-3 py-2.5 cursor-pointer hover:bg-panel-2"
                >
                  <input
                    type="checkbox"
                    checked={ist}
                    onChange={() => {
                      setGewählteIds(prev => {
                        const next = new Set(prev)
                        if (ist) next.delete(gruppe.id)
                        else next.add(gruppe.id)
                        return next
                      })
                    }}
                    className="mt-0.5 rounded border-line-strong text-brand-600 focus:ring-brand-500"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-ink">{gruppe.name}</span>
                      <span className={`text-xs px-1.5 rounded-full ${
                        gruppe.typ === 'pflicht' ? 'bg-red-100 text-red-700' : 'bg-panel-2 text-ink-muted'
                      }`}>
                        {gruppe.typ === 'pflicht' ? 'Pflicht' : 'Optional'}
                      </span>
                    </div>
                    <p className="text-xs text-ink-subtle mt-0.5">
                      {gruppe.modifikatoren.filter(m => m.aktiv).map(m => m.name).join(', ') || 'Keine Optionen'}
                    </p>
                  </div>
                </label>
              )
            })}
          </div>
          </>
          )}

          <div className="flex gap-2 pt-1">
            <Button variant="secondary" onClick={onClose} className="flex-1">Schließen</Button>
            {aktiveGruppen.length > 0 && (
              <Button
                onClick={() => speichernMutation.mutate([...gewählteIds])}
                loading={speichernMutation.isPending}
                className="flex-1"
              >
                Zuweisung speichern
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Hilfkomponente: Farb-Chip
// ---------------------------------------------------------------------------

import { farbeZuHex, type KategorieFarbe } from '@kassa/shared'
import { baumFlach, kategorieAnzeigeNamen, kategoriePfad } from '../lib/kategorie-baum'

/** Sortierbare Spaltenüberschrift: Klick sortiert, erneuter Klick dreht die Richtung. */
function SortKopf({
  spalte, sort, onSort, className = 'px-4', title, children,
}: {
  spalte:     ArtikelSortSpalte
  sort:       ArtikelSortierung
  onSort:     (s: ArtikelSortierung) => void
  className?: string
  title?:     string
  children:   React.ReactNode
}) {
  const aktiv = sort.spalte === spalte
  const pfeil = spalte === 'standard' ? '' : sort.richtung === 'auf' ? ' ▲' : ' ▼'
  return (
    <th
      className={`${className} py-2 font-semibold`}
      aria-sort={aktiv && spalte !== 'standard' ? (sort.richtung === 'auf' ? 'ascending' : 'descending') : undefined}
    >
      <button
        type="button"
        title={title}
        onClick={() => onSort(naechsteSortierung(sort, spalte))}
        className={`uppercase tracking-wide hover:text-brand-600 ${aktiv ? 'text-brand-600' : ''}`}
      >
        {children}{aktiv ? pfeil : ''}
      </button>
    </th>
  )
}

function FarbChip({ farbe }: { farbe: KategorieFarbe }) {
  // Hex-Palette statt Klassen-Map — trägt alle 20 Farben
  const hex = farbeZuHex(farbe) ?? '#9ca3af'
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium"
      style={{ backgroundColor: `${hex}22`, color: hex }}
    >
      {(KATEGORIE_FARBE_LABELS as Record<string, string>)[farbe] ?? farbe}
    </span>
  )
}
