import { lazy, Suspense, useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { allergeneAnzeige, artikelErlaubt, baueAuswahlPositionen, ausgeblendeteArtikelIds, FAVORITEN_TAB_ID, farbeZuHex, fragtNachOptionen, nachbarReiter, warengruppenWahl, kategorieAnzeigeNamen, kompakteArtikelListe, sichtbareGruppenFlach, sichtbarkeitsMengen, startReiter, type Artikel, type Kategorie, type ModifikatorGruppe, type ModifikatorAuswahl } from '@kassa/shared'
import { artikelApi, kategorieApi, modifikatorApi, tischTabApi, kellnerKonfigApi } from '../lib/api'
import { getAuth, clearAuth, gaengeAktiv as istGaengeAktiv, gaengeAnzahl, spracheAktiv as istSpracheAktiv } from '../lib/auth'
import { getKasseIdentity } from '../lib/kasse'
import { formatPreis } from '../lib/format'
import { useSwipe } from '../lib/useSwipe'
import { HilfeKnopf } from '../components/HilfeFenster'
import type { KorbPosition } from '../sprache/korb'

// Sprachbestellung (optionales Modul): der Dialog samt Spracherkennung wird NUR geladen, wenn der Betrieb das
// Modul hat und der Kellner die Sprechtaste antippt — alle anderen laden keinen Byte davon.
const SprachDialog = lazy(() => import('../sprache/SprachDialog'))

// ---------------------------------------------------------------------------
// Typen
// ---------------------------------------------------------------------------

interface KorbItem {
  artikel:       Artikel
  menge:         number
  modifikatoren: ModifikatorAuswahl[]
  /** Gänge-Steuerung: 0 = Sofort, 1..N = Gang (vom aktiven Gang geerbt) */
  gang:          number
}

/** Anzeige-Label eines Gangs (0 = Sofort). */
function gangLabel(g: number): string {
  return g === 0 ? 'Sofort' : `${g}. Gang`
}

type Phase = 'artikel' | 'modifikatoren'

/**
 * Reiter-Beschriftung: der Name, bei Namensgleichheit der Pfad „Eltern › Kind"
 * (mehrere Gruppen heißen z. B. „Alkoholfrei").
 */
function reiterBeschriftungen(alle: Kategorie[]): Map<string, string> {
  const anzeigeName = kategorieAnzeigeNamen(alle)
  return new Map(alle.map(k => [k.id, anzeigeName(k.id)] as const))
}

/** Pseudo-Kategorie-ID für den Favoriten-Reiter (kollidiert mit keiner UUID) — dieselbe wie an Kasse und Tisch. */
const FAVORITEN_KAT = FAVORITEN_TAB_ID

// gruppeId → (modId → menge)
type ModMengenMap = Map<string, Map<string, number>>

// ---------------------------------------------------------------------------
// Haupt-Komponente
// ---------------------------------------------------------------------------

export function ArtikelWaehlenPage() {
  const { tabId } = useParams<{ tabId: string }>()
  const navigate  = useNavigate()
  const qc        = useQueryClient()
  const identity  = getKasseIdentity()!
  const auth      = getAuth()!

  const [aktivKat,         setAktivKat]         = useState<string | null>(null)
  const [korb,             setKorb]             = useState<KorbItem[]>([])
  const [phase,            setPhase]            = useState<Phase>('artikel')
  const [aktuellerArtikel, setAktuellerArtikel] = useState<Artikel | null>(null)
  const [aktuelleGruppen,  setAktuelleGruppen]  = useState<ModifikatorGruppe[]>([])
  const [modMengen,        setModMengen]        = useState<ModMengenMap>(new Map())
  const [artikelMenge,     setArtikelMenge]     = useState(1)
  const [fehler,           setFehler]           = useState<string | null>(null)
  const [sprachOffen,      setSprachOffen]      = useState(false)

  // Gänge-Steuerung (Modul): aktiver Gang für neu gebuchte Artikel (0 = Sofort)
  const gaenge      = istGaengeAktiv()
  const anzahl      = gaengeAnzahl()
  const [aktiverGang, setAktiverGang] = useState(0)

  const katQuery = useQuery({
    queryKey: ['kategorien'],
    queryFn:  () => kategorieApi.list(true),
    staleTime: 30_000,
  })

  const artikelQuery = useQuery({
    queryKey: ['artikel', identity.mandantId],
    queryFn:  () => artikelApi.list(identity.mandantId),
    staleTime: 30_000,
  })

  const konfigQuery = useQuery({
    queryKey:  ['kellner-konfig', identity.kasseId],
    queryFn:   () => kellnerKonfigApi.get(identity.kasseId),
    staleTime: 30_000,
  })

  // Favoriten dieser Kasse (mit Platzhaltern); leer = globale istFavorit-Liste
  const favoritenQuery = useQuery({
    queryKey:  ['kasse-favoriten', identity.kasseId],
    queryFn:   () => kellnerKonfigApi.favoriten(identity.kasseId),
    staleTime: 30_000,
  })

  // Eigene Artikel-Anordnung dieser Kasse je Warengruppe (leer = Standard)
  const layoutsQuery = useQuery({
    queryKey:  ['kasse-artikel-layouts', identity.kasseId],
    queryFn:   () => kellnerKonfigApi.artikelLayouts(identity.kasseId),
    staleTime: 30_000,
  })

  // Tisch-Info für die Kopfzeile (teilt den Cache mit der Tab-Seite)
  const tabQuery = useQuery({
    queryKey:  ['tisch-tab', tabId],
    queryFn:   () => tischTabApi.get(tabId!),
    enabled:   !!tabId,
    staleTime: 10_000,
  })

  // Warengruppen-Sichtbarkeit dieser Kasse (leer = alle) — wie an der stationären Kasse: JEDE Gruppe einzeln gewählt,
  // ein Haken gilt nicht automatisch für Untergruppen. Untergruppen werden hier flach als eigene Reiter gezeigt
  // („Bar › Alkoholfrei"), in Baum-Reihenfolge (ein Kachel-Raster wie an der Kasse gibt es in der Kellner-App nicht) —
  // einen Zugang über die Elterngruppe braucht es daher nicht.
  const sichtbareIds = konfigQuery.data?.sichtbareKategorieIds
  const sichtbarkeit = sichtbarkeitsMengen(katQuery.data ?? [], sichtbareIds)
  const kategorien   = sichtbareGruppenFlach(katQuery.data ?? [], sichtbareIds)
  const reiterLabel  = reiterBeschriftungen(katQuery.data ?? [])
  const alleArtikel  = artikelQuery.data ?? []
  // An dieser Kasse in ihrer Warengruppe ausgeblendet (Suche/Favoriten bleiben unberührt)
  const ausgeblendet = ausgeblendeteArtikelIds(alleArtikel, layoutsQuery.data)

  // Nur Favoriten aus Warengruppen, die an dieser Kasse gewählt sind
  const kategorieSichtbar = (a: Artikel) => artikelErlaubt(a, sichtbarkeit)

  // Kassen-Liste (mit Platzhaltern = null) geht vor; sonst globale istFavorit-Liste
  const kassenEintraege = favoritenQuery.data?.eintraege ?? []
  const favoriten: (Artikel | null)[] = kassenEintraege.length > 0
    ? kassenEintraege
        .map(e => (e.artikelId === null ? null : alleArtikel.find(a => a.id === e.artikelId)))
        .filter((x): x is Artikel | null => x !== undefined)
        .filter(x => x === null || kategorieSichtbar(x))
    : alleArtikel
        .filter(a => a.istFavorit && kategorieSichtbar(a))
        .sort((a, b) => a.favoritenReihenfolge - b.favoritenReihenfolge)
  const favoritenAktiv = (konfigQuery.data?.kellnerFavoritenAktiv ?? false)
    && favoriten.some(f => f !== null)

  // Start-Reiter erst wählen, wenn Konfiguration UND Artikel da sind — sonst
  // gewinnt die erste Warengruppe, weil die Favoritenliste noch leer scheint.
  // Welcher Reiter zuerst kommt, stellt die Kasse selbst ein (Einstellungen → Kassen & Drucker); hat sie nur EINE
  // Warengruppe, öffnet die sich von selbst. Dieselbe Regel wie an Kasse und Tisch: @kassa/shared (start-reiter).
  if (aktivKat === null && !konfigQuery.isLoading && !artikelQuery.isLoading && !katQuery.isLoading && !favoritenQuery.isLoading && !layoutsQuery.isLoading) {
    const mitArtikeln = kategorien.filter(k => alleArtikel.some(a => a.kategorieId === k.id && !ausgeblendet.has(a.id)))
    const start = startReiter(
      {
        hatFavoriten: favoritenAktiv,
        hatSonstige:  false,
        kategorieIds: kategorien.map(k => k.id),
        kategorieIdsMitArtikeln: mitArtikeln.map(k => k.id),
      },
      { startFavoriten: konfigQuery.data?.startFavoriten, startKategorieId: konfigQuery.data?.startKategorieId },
    )
    if (start) setAktivKat(start)
  }

  const artikelInKat: (Artikel | null)[] = aktivKat === FAVORITEN_KAT
    ? favoriten
    // Eigene Anordnung dieser Kasse: deren Reihenfolge, ausgeblendete entfallen, ohne Leerfelder (die Reiter hier sind
    // kompakte Listen, Untergruppen eigene Reiter); ohne sie wie bisher nach reihenfolge
    : kompakteArtikelListe(
        alleArtikel.filter(a => a.kategorieId === aktivKat),
        layoutsQuery.data?.find(l => l.kategorieId === aktivKat)?.eintraege,
      )

  function mengeImKorb(artikelId: string) {
    return korb.filter(k => k.artikel.id === artikelId).reduce((s, k) => s + k.menge, 0)
  }

  /** Was dieser Tisch von dem Artikel schon gebucht hat (für das Mengen-Badge, wie an der Kasse) */
  function mengeGebucht(artikelId: string) {
    return (tabQuery.data?.positionen ?? []).filter(p => p.artikelId === artikelId).reduce((s, p) => s + p.menge, 0)
  }

  // Wischen links/rechts wechselt den Reiter (zusätzlich zu den Tasten); Reihenfolge wie in der Leiste
  const reiterIds = [...(favoritenAktiv ? [FAVORITEN_KAT] : []), ...kategorien.map(k => k.id)]
  const swipe = useSwipe((richtung) => {
    const ziel = nachbarReiter(reiterIds, aktivKat, richtung)
    if (ziel) setAktivKat(ziel)
  })
  // Der gewählte Reiter bleibt in der scrollbaren Leiste sichtbar (auch wenn er per Wisch gewechselt wurde)
  useEffect(() => {
    document.querySelector('[data-reiter-aktiv="true"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })
  }, [aktivKat])

  // ---------------------------------------------------------------------------
  // Modifikator-Mengen-Helfer
  // ---------------------------------------------------------------------------

  function getModMenge(gruppeId: string, modId: string): number {
    return modMengen.get(gruppeId)?.get(modId) ?? 0
  }

  function gruppenGesamtMenge(gruppeId: string): number {
    const m = modMengen.get(gruppeId)
    if (!m) return 0
    return [...m.values()].reduce((s, v) => s + v, 0)
  }

  function aendereModMenge(gruppeId: string, modId: string, delta: number, maxAuswahl: number | null) {
    setModMengen(prev => {
      const next = new Map(prev)
      const gruppe = new Map(next.get(gruppeId) ?? [])
      const aktuell = gruppe.get(modId) ?? 0
      const neu = Math.max(0, aktuell + delta)

      if (delta > 0 && maxAuswahl !== null) {
        const gesamtOhneAktuell = gruppenGesamtMenge(gruppeId) - aktuell
        if (gesamtOhneAktuell + neu > maxAuswahl) return prev
      }

      if (neu === 0) gruppe.delete(modId)
      else gruppe.set(modId, neu)

      next.set(gruppeId, gruppe)
      return next
    })
  }

  // ---------------------------------------------------------------------------
  // Artikel-Screen: Artikel ohne Modifikatoren direkt in Korb
  // ---------------------------------------------------------------------------

  async function artikelWaehlen(a: Artikel) {
    // Theken-Modus = Direktverkauf: je nach Kasse/Warengruppe/Artikel (@kassa/shared fragtNachOptionen) ohne Abfrage
    // in den Korb. Tisch-Bestellungen fragen immer — dort wird für Küche/Schank bestellt.
    if (konfigQuery.data?.kellnerModus === 'theke' && !fragtNachOptionen({
      kasse:       konfigQuery.data.optionenAbfrage,
      warengruppe: warengruppenWahl(katQuery.data ?? [], a.kategorieId),
      artikel:     a.optionenAbfrage,
    })) {
      addToKorb(a, 1, [])
      return
    }
    const gruppen = await modifikatorApi.getGruppenFuerArtikel(a.id).catch(() => [])
    const aktiv   = gruppen.filter(g => g.aktiv)
    if (aktiv.length > 0) {
      setAktuellerArtikel(a)
      setAktuelleGruppen(aktiv)
      setModMengen(new Map())
      setArtikelMenge(1)
      setFehler(null)
      setPhase('modifikatoren')
    } else {
      addToKorb(a, 1, [])
    }
  }

  /** Sprachbestellung: bestätigte Vorschläge in den Korb — derselbe Weg wie das Antippen. */
  function sprachUebernehmen(positionen: KorbPosition[]) {
    for (const p of positionen) addToKorb(p.artikel, p.menge, p.modifikatoren)
  }

  /** Sprachbestellung: Optionen eines Artikels von Hand wählen (immer mit Abfrage, auch an der Theke). */
  async function optionenManuell(a: Artikel, menge: number) {
    setSprachOffen(false)
    const gruppen = (await modifikatorApi.getGruppenFuerArtikel(a.id).catch(() => [])).filter(g => g.aktiv)
    if (gruppen.length === 0) { addToKorb(a, menge, []); return }
    setAktuellerArtikel(a)
    setAktuelleGruppen(gruppen)
    setModMengen(new Map())
    setArtikelMenge(menge)
    setFehler(null)
    setPhase('modifikatoren')
  }

  function addToKorb(a: Artikel, menge: number, mods: ModifikatorAuswahl[]) {
    const gang = gaenge ? aktiverGang : 0
    setKorb(prev => {
      const idx = prev.findIndex(k =>
        k.artikel.id === a.id &&
        k.gang === gang &&
        JSON.stringify(k.modifikatoren) === JSON.stringify(mods)
      )
      if (idx === -1) return [...prev, { artikel: a, menge, modifikatoren: mods, gang }]
      return prev.map((k, i) => i === idx ? { ...k, menge: k.menge + menge } : k)
    })
  }

  function removeFromKorb(artikelId: string) {
    setKorb(prev => {
      const idx = [...prev].reverse().findIndex(k => k.artikel.id === artikelId)
      if (idx === -1) return prev
      const realIdx = prev.length - 1 - idx
      const item = prev[realIdx]!
      if (item.menge <= 1) return prev.filter((_, i) => i !== realIdx)
      return prev.map((k, i) => i === realIdx ? { ...k, menge: k.menge - 1 } : k)
    })
  }

  // ---------------------------------------------------------------------------
  // Modifikatoren-Screen: Validierung + Buchung
  // ---------------------------------------------------------------------------

  /** Validiert, baut Mods-Array und bucht in den Korb. Gibt false zurück bei Fehler. */
  function versucheHinzufügen(): boolean {
    if (!aktuellerArtikel) return false

    for (const g of aktuelleGruppen.filter(g => g.typ === 'pflicht')) {
      if (gruppenGesamtMenge(g.id) === 0) {
        setFehler(`Bitte mindestens eine Option für „${g.name}" wählen`)
        return false
      }
    }

    // Normal eine Position mit allen Optionen; bei „Jede Auswahl = eigener Artikel" (z. B. Spritzer süß/Sommer/weiß)
    // eine Position je gewählter Option mit deren Anzahl (@kassa/shared baueAuswahlPositionen)
    for (const p of baueAuswahlPositionen(aktuelleGruppen, modMengen)) {
      // Gesamtaufschlag: Aufschlag × Menge pro Mod
      const aufschlag = p.modifikatoren.reduce((s, m) => s + m.aufschlagCent * (m.menge ?? 1), 0)
      addToKorb(
        { ...aktuellerArtikel, preisBruttoCent: aktuellerArtikel.preisBruttoCent + aufschlag },
        artikelMenge * p.menge,
        p.modifikatoren,
      )
    }
    setFehler(null)
    return true
  }

  function buchenUndWeiter() {
    if (!versucheHinzufügen()) return
    setPhase('artikel')
    setAktuellerArtikel(null)
  }

  function nochEinmal() {
    if (!versucheHinzufügen()) return
    // Selber Artikel, komplett frische Konfiguration
    setModMengen(new Map())
    setArtikelMenge(1)
    setFehler(null)
  }

  // ---------------------------------------------------------------------------
  // Zum Tab bonieren
  // ---------------------------------------------------------------------------

  const speichernMutation = useMutation({
    mutationFn: async () => {
      const tab = await tischTabApi.get(tabId!)
      return tischTabApi.aktualisierePositionen(tab.id, [
        ...tab.positionen,
        ...korb.map(k => ({
          artikelId:       k.artikel.id,
          bezeichnung:     k.artikel.bezeichnung,
          preisBruttoCent: k.artikel.preisBruttoCent,
          menge:           k.menge,
          station:         k.artikel.station ?? undefined,
          modifikatoren:   k.modifikatoren.length > 0 ? k.modifikatoren : undefined,
          ...(gaenge ? { gang: k.gang } : {}),
        })),
      ])
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tisch-tab', tabId] })
      qc.invalidateQueries({ queryKey: ['artikel', identity.mandantId] })
      navigate(`/tab/${tabId}`)
    },
    onError: (err) => setFehler(err instanceof Error ? err.message : 'Fehler'),
  })

  const korbGesamt = korb.reduce((s, k) => s + k.artikel.preisBruttoCent * k.menge, 0)
  const korbAnzahl = korb.reduce((s, k) => s + k.menge, 0)

  // ---------------------------------------------------------------------------
  // Modifikatoren-Screen
  // ---------------------------------------------------------------------------

  if (phase === 'modifikatoren' && aktuellerArtikel) {
    const basisPreis = aktuellerArtikel.preisBruttoCent
    // Vorschau-Gesamtpreis inklusive aller gewählten Aufschläge × Mengen
    const aufschlagVorschau = aktuelleGruppen.flatMap(g =>
      g.modifikatoren.map(m => (modMengen.get(g.id)?.get(m.id) ?? 0) * m.aufschlagCent)
    ).reduce((s, v) => s + v, 0)
    const einzelPreis = basisPreis + aufschlagVorschau
    const gesamtPreis = einzelPreis * artikelMenge

    return (
      <div className="min-h-screen bg-surface flex flex-col max-w-lg mx-auto">

        {/* Header */}
        <div className="bg-panel border-b border-line px-4 py-4 sticky top-0 z-10">
          <div className="flex items-center gap-3">
            <button
              onClick={() => { setPhase('artikel'); setFehler(null) }}
              className="text-ink-subtle text-2xl leading-none shrink-0"
            >‹</button>
            <div className="flex-1 min-w-0">
              <h1 className="font-black text-ink text-lg leading-tight truncate">
                {aktuellerArtikel.bezeichnung}
              </h1>
              <p className="text-xs text-ink-subtle">Optionen &amp; Menge</p>
            </div>
          </div>

          {/* Artikelmenge-Zähler */}
          <div className="mt-3 flex items-center justify-between bg-surface rounded-2xl px-4 py-3">
            <div>
              <p className="text-xs text-ink-subtle font-medium">Anzahl</p>
              <p className="text-sm font-mono text-ink-muted mt-0.5">
                {formatPreis(einzelPreis)} × {artikelMenge} = <span className="font-black text-brand-700">{formatPreis(gesamtPreis)}</span>
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setArtikelMenge(m => Math.max(1, m - 1))}
                className="w-10 h-10 rounded-xl border-2 border-brand-300 text-brand-700 font-black text-xl flex items-center justify-center active:scale-90 transition"
              >−</button>
              <span className="w-8 text-center font-black text-xl text-ink">{artikelMenge}</span>
              <button
                onClick={() => setArtikelMenge(m => m + 1)}
                className="w-10 h-10 rounded-xl bg-brand-600 text-white font-black text-xl flex items-center justify-center active:scale-90 transition"
              >+</button>
            </div>
          </div>
        </div>

        {/* Gruppen */}
        <div className="flex-1 p-4 space-y-6 pb-36">
          {aktuelleGruppen.map(g => {
            const gesamtMenge = gruppenGesamtMenge(g.id)
            const maxErreicht = g.maxAuswahl !== null && gesamtMenge >= g.maxAuswahl

            return (
              <div key={g.id}>
                <div className="flex items-center gap-2 mb-3">
                  <p className="font-black text-ink">{g.name}</p>
                  {g.typ === 'pflicht' ? (
                    <span className="text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded-full font-bold">
                      Pflicht
                    </span>
                  ) : (
                    <span className="text-xs bg-panel-2 text-ink-subtle px-2 py-0.5 rounded-full">
                      Optional
                    </span>
                  )}
                  {g.jeAuswahlArtikel && (
                    <span className="text-xs text-ink-subtle">· jede Auswahl = eigener Artikel</span>
                  )}
                  {g.maxAuswahl !== null && (
                    <span className="text-xs text-ink-subtle ml-auto">
                      {gesamtMenge}/{g.maxAuswahl}
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  {g.modifikatoren.filter(m => m.aktiv).map(m => {
                    const menge   = getModMenge(g.id, m.id)
                    const gesperrt = menge === 0 && maxErreicht

                    return (
                      <div
                        key={m.id}
                        className={`bg-panel rounded-2xl border-2 px-4 py-3 flex items-center gap-3 transition ${
                          menge > 0
                            ? 'border-brand-500'
                            : gesperrt
                            ? 'border-line opacity-40'
                            : 'border-line'
                        }`}
                      >
                        {/* Name + Aufschlag */}
                        <div className="flex-1 min-w-0">
                          <p className={`font-semibold text-sm ${menge > 0 ? 'text-brand-900' : 'text-ink'}`}>
                            {m.name}
                          </p>
                          {m.aufschlagCent !== 0 && (
                            <p className={`text-xs font-mono mt-0.5 ${m.aufschlagCent > 0 ? 'text-orange-600' : 'text-brand-600'}`}>
                              {m.aufschlagCent > 0 ? '+' : ''}{formatPreis(m.aufschlagCent)}
                            </p>
                          )}
                        </div>

                        {/* Menge-Zähler */}
                        {menge === 0 ? (
                          <button
                            onClick={() => aendereModMenge(g.id, m.id, 1, g.maxAuswahl)}
                            disabled={gesperrt}
                            className="w-9 h-9 rounded-xl bg-brand-600 text-white font-black text-xl flex items-center justify-center active:scale-90 transition disabled:opacity-30 shrink-0"
                          >+</button>
                        ) : (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={() => aendereModMenge(g.id, m.id, -1, g.maxAuswahl)}
                              className="w-8 h-8 rounded-xl border-2 border-brand-300 text-brand-700 font-black text-lg flex items-center justify-center active:scale-90 transition"
                            >−</button>
                            <span className="w-6 text-center font-black text-ink text-sm">{menge}</span>
                            <button
                              onClick={() => aendereModMenge(g.id, m.id, 1, g.maxAuswahl)}
                              disabled={maxErreicht}
                              className="w-8 h-8 rounded-xl bg-brand-600 text-white font-black text-lg flex items-center justify-center active:scale-90 transition disabled:opacity-30"
                            >+</button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>

        {/* Footer: zwei Buttons */}
        <div className="fixed bottom-0 left-0 right-0 max-w-lg mx-auto bg-panel border-t border-line p-4 space-y-2">
          {fehler && <p className="text-red-500 text-sm text-center font-medium">{fehler}</p>}

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={nochEinmal}
              className="py-4 rounded-2xl border-2 border-brand-500 text-brand-700 font-black text-sm active:scale-95 transition flex flex-col items-center gap-0.5"
            >
              <span>Noch einmal</span>
              <span className="text-xs font-normal text-brand-600 opacity-80">{aktuellerArtikel.bezeichnung}</span>
            </button>

            <button
              onClick={buchenUndWeiter}
              className="py-4 rounded-2xl bg-brand-600 text-white font-black text-sm active:scale-95 transition flex flex-col items-center gap-0.5"
            >
              <span>Buchen &amp; weiter</span>
              <span className="text-xs font-normal opacity-80">{formatPreis(gesamtPreis)}</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ---------------------------------------------------------------------------
  // Artikel-Screen
  // ---------------------------------------------------------------------------

  const isLoading = katQuery.isLoading || artikelQuery.isLoading

  return (
    <div className="min-h-screen bg-surface flex flex-col max-w-lg mx-auto">
      {/* Header */}
      <div className="bg-panel border-b border-line px-4 py-4 sticky top-0 z-10">
        <div className="flex items-center gap-3">
          {konfigQuery.data?.kellnerModus === 'theke' ? (
            // Theke: es gibt keine Tischliste, zu der „zurück" führen könnte
            <button
              onClick={() => { clearAuth(); navigate('/login', { replace: true }) }}
              title="Abmelden"
              className="text-ink-subtle text-xl leading-none p-1"
            >⏏</button>
          ) : (
            <button onClick={() => navigate('/')} className="text-ink-subtle text-2xl leading-none">‹</button>
          )}
          <div className="flex-1 min-w-0">
            <h1 className="font-black text-ink text-lg leading-tight truncate">
              {konfigQuery.data?.kellnerModus === 'theke'
                ? 'Theke'
                : tabQuery.data ? `Tisch ${tabQuery.data.tischNummer}` : 'Artikel wählen'}
            </h1>
            <p className="text-xs text-ink-subtle">{auth.user.name}</p>
          </div>
          {/* Zur Tab-Ansicht: bonieren, kassieren, Positionen */}
          <button
            onClick={() => navigate(`/tab/${tabId}`)}
            className="shrink-0 rounded-xl border-2 border-line px-3 py-2 text-sm font-bold text-ink-muted hover:border-brand-400 active:scale-95 transition"
          >
            {tabQuery.data && tabQuery.data.positionen.length > 0
              ? `${konfigQuery.data?.kellnerModus === 'theke' ? 'Kassieren' : `${tabQuery.data.positionen.length} Pos.`} · ${formatPreis(tabQuery.data.summeGesamtCent)}`
              : 'Übersicht'} ›
          </button>
          {istSpracheAktiv() && (
            <button
              type="button"
              data-testid="sprache-knopf"
              onClick={() => setSprachOffen(true)}
              aria-label="Sprachbestellung"
              title="Sprachbestellung"
              className="shrink-0 h-9 w-9 rounded-full border-2 border-line text-base leading-none active:scale-95 transition"
            >🎙</button>
          )}
          <HilfeKnopf />
        </div>

        {/* Gang-Wähler: neu gebuchte Artikel erben den aktiven Gang (0 = Sofort) */}
        {gaenge && (
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1 scrollbar-none" data-swipe-aus>
            {[0, ...Array.from({ length: anzahl }, (_, i) => i + 1)].map(g => (
              <button
                key={g}
                onClick={() => setAktiverGang(g)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black whitespace-nowrap transition shrink-0 ${
                  aktiverGang === g
                    ? 'bg-amber-500 text-white shadow-sm'
                    : 'border border-line-strong bg-panel text-ink-muted'
                }`}
              >
                {gangLabel(g)}
              </button>
            ))}
          </div>
        )}

        {kategorien.length > 0 && (
          <div className="mt-3 flex gap-1 overflow-x-auto pb-1 scrollbar-none" data-swipe-aus>
            {favoritenAktiv && (
              <button
                data-reiter-aktiv={aktivKat === FAVORITEN_KAT}
                onClick={() => setAktivKat(FAVORITEN_KAT)}
                className={`px-4 py-1.5 rounded-xl text-sm font-bold whitespace-nowrap transition shrink-0 ${
                  aktivKat === FAVORITEN_KAT
                    ? 'bg-amber-500 text-white'
                    : 'text-amber-600 hover:bg-panel-2'
                }`}
              >
                ★ Favoriten
              </button>
            )}
            {kategorien.map(k => (
              <button
                key={k.id}
                data-reiter-aktiv={aktivKat === k.id}
                onClick={() => setAktivKat(k.id)}
                className={`px-4 py-1.5 rounded-xl text-sm font-bold whitespace-nowrap transition shrink-0 ${
                  aktivKat === k.id
                    ? 'bg-brand-600 text-white'
                    : 'text-ink-muted hover:bg-panel-2'
                }`}
              >
                {reiterLabel.get(k.id) ?? k.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Artikel — kompakte Kacheln (Spaltenzahl = gemeinsame Kassen-Einstellung
          „Artikel je Zeile"): Antippen bucht +1, das kleine − nimmt wieder raus.
          Name groß, Preis klein. */}
      <div className="flex-1 p-3 pb-36" data-testid="artikel-bereich" {...swipe}>
        {isLoading && (
          <div className="flex justify-center py-12">
            <div className="w-8 h-8 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {!isLoading && artikelInKat.length === 0 && (
          <div className="text-center py-12 text-ink-subtle text-sm">
            Keine Artikel in dieser Kategorie.
          </div>
        )}

        <div
          // auto-rows-fr: alle Zeilen so hoch wie die höchste Kachel — alle Tasten gleich groß
          className="grid auto-rows-fr gap-2"
          style={{ gridTemplateColumns: `repeat(${konfigQuery.data?.artikelProZeile ?? 4}, minmax(0, 1fr))` }}
        >
          {artikelInKat.map((a, idx) => {
            // Platzhalter (nur im Favoriten-Reiter): graue, gesperrte Kachel
            if (a === null) {
              return (
                <div
                  key={`platzhalter-${idx}`}
                  data-testid="artikel-platzhalter"
                  aria-hidden
                  className="rounded-2xl border-2 border-dashed border-line bg-panel/50 min-h-[5.25rem]"
                />
              )
            }
            const menge      = mengeImKorb(a.id)
            const gesamt     = menge + mengeGebucht(a.id)
            // Gebucht hat der Server schon abgebucht — was im Korb liegt, zieht die Anzeige sofort ab
            const ausverkauft = a.lagerstandMenge !== null && a.lagerstandMenge !== undefined && a.lagerstandMenge - menge <= 0
            // Eigene Artikel-Farbe geht vor, sonst die der Warengruppe
            const farbName = a.farbe ?? kategorien.find(k => k.id === a.kategorieId)?.farbe
            const farbeHex = farbName ? farbeZuHex(farbName) : undefined
            return (
              <button
                key={a.id}
                data-testid="artikel-kachel"
                onClick={() => !ausverkauft && artikelWaehlen(a)}
                // Liegt der Rest schon im Korb, bleibt die Kachel bedienbar — sonst ließe sich nichts mehr herausnehmen
                disabled={ausverkauft && menge === 0}
                style={farbeHex && !ausverkauft && menge === 0 ? { borderTopColor: farbeHex, borderTopWidth: 6 } : {}}
                className={`relative rounded-2xl border-2 p-2 pb-1.5 min-h-[5.25rem] flex flex-col justify-between text-left active:scale-95 transition ${
                  ausverkauft && menge === 0
                    ? 'bg-panel border-line opacity-40'
                    : menge > 0
                    ? 'bg-brand-50 border-brand-500'
                    : 'bg-panel border-line hover:border-brand-300'
                }`}
              >
                <p className="font-bold text-ink text-sm leading-snug break-words [display:-webkit-box] [-webkit-line-clamp:3] [-webkit-box-orient:vertical] overflow-hidden">
                  {a.bezeichnung}
                </p>
                {ausverkauft ? (
                  <p className="text-[11px] text-red-500 font-bold mt-1">Ausverkauft</p>
                ) : (
                  <p className="text-xs text-ink-subtle font-mono mt-1">{formatPreis(a.preisBruttoCent)}</p>
                )}
                {a.allergene && !ausverkauft && (
                  <p className="text-[10px] font-semibold tracking-wide text-ink-subtle leading-none mt-0.5">
                    {allergeneAnzeige(a.allergene)}
                  </p>
                )}

                {/* Mengen-Badge: am Tisch gebucht + im Korb; Minus nur für das, was noch im Korb liegt */}
                {gesamt > 0 && (
                  <span data-testid="artikel-menge" className="absolute -top-1.5 -right-1.5 min-w-[1.4rem] h-[1.4rem] rounded-full bg-brand-600 text-white text-xs font-black flex items-center justify-center px-1 shadow">
                    {gesamt}
                  </span>
                )}
                {menge > 0 && (
                  <>
                    <span
                      role="button"
                      onClick={e => { e.stopPropagation(); removeFromKorb(a.id) }}
                      className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-panel border-2 border-brand-400 text-brand-700 font-black text-base flex items-center justify-center shadow active:scale-90 transition"
                    >−</span>
                  </>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {sprachOffen && (
        <Suspense fallback={null}>
          <SprachDialog
            artikel={alleArtikel.filter(kategorieSichtbar)}
            tischNummer={tabQuery.data?.tischNummer ?? null}
            onUebernehmen={sprachUebernehmen}
            onManuell={(a, menge) => { void optionenManuell(a, menge) }}
            onSchliessen={() => setSprachOffen(false)}
          />
        </Suspense>
      )}

      {/* Footer */}
      {korbAnzahl > 0 && (
        <div className="fixed bottom-0 left-0 right-0 max-w-lg mx-auto bg-panel border-t border-line p-4 space-y-2">
          {fehler && <p className="text-red-500 text-sm text-center">{fehler}</p>}
          <button
            onClick={() => speichernMutation.mutate()}
            disabled={speichernMutation.isPending}
            className="w-full py-4 rounded-2xl bg-brand-600 text-white font-black text-lg active:scale-95 transition disabled:opacity-50 flex items-center justify-between px-6"
          >
            <span className="bg-brand-500 rounded-xl px-2 py-0.5 text-sm">{korbAnzahl} Artikel</span>
            <span>{speichernMutation.isPending ? 'Wird gespeichert…' : 'Zum Tab hinzufügen'}</span>
            <span className="font-mono">{formatPreis(korbGesamt)}</span>
          </button>
        </div>
      )}
    </div>
  )
}
