import { useState, useMemo, useCallback } from 'react'
import { useQuery, useQueries } from '@tanstack/react-query'
import type { ArtikelBerichtResponse, BerichtGesamt, BerichtGruppierung, BerichtResponse, KassenVergleichResponse, KassenVergleichZeile, KellnerBerichtResponse, KellnerBerichtZeile, KuechenBerichtResponse, Station, StundenBerichtResponse, StundenBerichtZeile, WarengruppeBerichtResponse } from '@kassa/shared'
import { STATION_LABELS, beginnFuer } from '@kassa/shared'
import { berichtApi } from '../lib/api'
import { getAuth, hasBerechtigung, tagesRegel } from '../lib/auth'
import { getKasseIdentity } from '../lib/kasse'
import { berichtPdfVorschauUrl, downloadBerichtPdf } from '../lib/pdf'
import { PdfVorschauModal } from '../components/PdfVorschauModal'
import { formatPreis } from '../lib/format'
import { addTage, endeDesMonats, heuteGeschaeftstag, heuteKalendertag, montagDerWoche } from '../lib/geschaeftstag'
import { Button } from '../components/ui/Button'
import { AbrechnungsDruckerAuswahl, useAbrechnungsDrucker } from '../components/AbrechnungsDrucker'

// ---------------------------------------------------------------------------
// Datum-Helfer
// ---------------------------------------------------------------------------

/**
 * YYYY-MM-DD für heute — der aktuelle GESCHÄFTSTAG (um 02:00 nachts bei
 * Tagesbeginn 06:00 noch der Vortag). Alle Zeiträume (Heute, Woche, Monat …)
 * rechnen von hier aus, und der Server wertet von/bis als Geschäftstage aus.
 */
function heute(): string {
  return heuteGeschaeftstag()
}

/** Ersten Tag der ISO-Woche (Montag) für ein gegebenes YYYY-MM-DD */
function startDerWoche(datum: string): string {
  return montagDerWoche(datum)
}

/** YYYY-MM-01 für gegebenes Datum */
function startDesMonats(datum: string): string {
  return datum.slice(0, 7) + '-01'
}

/** YYYY-01-01 */
function startDesJahres(datum: string): string {
  return datum.slice(0, 4) + '-01-01'
}

/** YYYY-12-31 */
function endeDesJahres(datum: string): string {
  return datum.slice(0, 4) + '-12-31'
}

type ZeitraumPreset = 'heute' | 'gestern' | 'woche' | 'monat' | 'quartal' | 'jahr' | 'individuell'

interface ZeitraumOption {
  key:   ZeitraumPreset
  label: string
}

const ZEITRAUM_OPTIONEN: ZeitraumOption[] = [
  { key: 'heute',       label: 'Heute' },
  { key: 'gestern',     label: 'Gestern' },
  { key: 'woche',       label: 'Diese Woche' },
  { key: 'monat',       label: 'Dieser Monat' },
  { key: 'quartal',     label: 'Dieses Quartal' },
  { key: 'jahr',        label: 'Dieses Jahr' },
  { key: 'individuell', label: 'Individuell' },
]

function berechneZeitraum(preset: ZeitraumPreset, h: string): { von: string; bis: string } {
  switch (preset) {
    case 'heute':   return { von: h, bis: h }
    case 'gestern': { const g = addTage(h, -1); return { von: g, bis: g } }
    case 'woche':   return { von: startDerWoche(h),  bis: addTage(startDerWoche(h), 6) }
    case 'monat':   return { von: startDesMonats(h),  bis: endeDesMonats(h) }
    case 'quartal': {
      const m = parseInt(h.slice(5, 7))
      const qStart = Math.floor((m - 1) / 3) * 3 + 1
      const vonStr = `${h.slice(0, 4)}-${String(qStart).padStart(2, '0')}-01`
      const bisStr = endeDesMonats(`${h.slice(0, 4)}-${String(qStart + 2).padStart(2, '0')}-01`)
      return { von: vonStr, bis: bisStr }
    }
    case 'jahr':    return { von: startDesJahres(h), bis: endeDesJahres(h) }
    case 'individuell': return { von: h, bis: h }
  }
}

function standardGruppierung(preset: ZeitraumPreset): BerichtGruppierung {
  if (preset === 'jahr' || preset === 'quartal') return 'monat'
  if (preset === 'monat') return 'woche'
  return 'tag'
}

// ---------------------------------------------------------------------------
// Haupt-Komponente
// ---------------------------------------------------------------------------

type BerichtTab = 'gesamtumsatz' | 'umsatz' | 'zahlungsart' | 'warengruppe' | 'artikel' | 'stunden' | 'wochentag' | 'kellner' | 'kueche' | 'vergleich' | 'kassen'

const TABS: [BerichtTab, string][] = [
  ['gesamtumsatz', 'Übersicht'],
  ['umsatz',       'Umsatz'],
  ['zahlungsart',  'Zahlungsart'],
  ['warengruppe',  'Warengruppe'],
  ['artikel',      'Artikel'],
  ['stunden',      'Tageszeit'],
  ['wochentag',    'Wochentag'],
  ['kellner',      'Kellner'],
  ['kueche',       'Küche'],
  ['vergleich',    'Vergleich'],
  ['kassen',       'Kassen'],
]

export function BerichtePage() {
  const tagesbeginnHeute = beginnFuer(tagesRegel(), heuteKalendertag())
  // ?tab=kueche etc. — Deep-Link vom Dashboard (Küchen-Laufzeiten-Karte)
  const [aktTab, setAktTab] = useState<BerichtTab>(() => {
    const t = new URLSearchParams(window.location.search).get('tab')
    return TABS.some(([tab]) => tab === t) ? (t as BerichtTab) : 'gesamtumsatz'
  })

  const berichteDrucker = useAbrechnungsDrucker('berichte')

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-ink">Berichte</h1>
        <p className="mt-1 text-sm text-ink-muted">Umsatz- und Artikel-Auswertungen</p>
        {/* Verschobener Tagesbeginn: klarstellen, was ein „Tag" in allen Auswertungen ist */}
        {tagesbeginnHeute !== '00:00' && (
          <p data-testid="berichte-geschaeftstag-hinweis" className="mt-1 text-xs text-ink-subtle">
            Alle Zeiträume sind Geschäftstage (Tagesbeginn {tagesbeginnHeute} Uhr): Ein Tag läuft von {tagesbeginnHeute} Uhr bis
            {' '}{tagesbeginnHeute} Uhr des Folgetages — eine Schicht über Mitternacht zählt zu dem Tag, an dem sie begonnen hat.
          </p>
        )}
      </div>

      {hasBerechtigung('einstellungen') && (
        <div className="rounded-lg bg-panel shadow-sm border border-line p-4">
          <AbrechnungsDruckerAuswahl
            label="Drucker für Berichte"
            auswahl={berichteDrucker.auswahl}
            drucker={berichteDrucker.drucker}
            onChange={berichteDrucker.waehle}
          />
        </div>
      )}

      <div className="flex gap-1 border-b border-line overflow-x-auto">
        {TABS.map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            onClick={() => setAktTab(tab)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition whitespace-nowrap ${
              aktTab === tab
                ? 'border-brand-600 text-brand-700'
                : 'border-transparent text-ink-muted hover:text-ink hover:border-line-strong'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {aktTab === 'gesamtumsatz' && <GesamtumsatzBericht />}
      {aktTab === 'umsatz'       && <UmsatzBericht />}
      {aktTab === 'zahlungsart'  && <ZahlungsartBericht />}
      {aktTab === 'warengruppe'  && <WarengruppeBericht />}
      {aktTab === 'artikel'      && <ArtikelBericht />}
      {aktTab === 'stunden'      && <StundenBericht />}
      {aktTab === 'wochentag'    && <WochentagBericht />}
      {aktTab === 'kellner'      && <KellnerBericht />}
      {aktTab === 'kueche'       && <KuechenBericht />}
      {aktTab === 'vergleich'    && <VergleichBericht />}
      {aktTab === 'kassen'       && <KassenVergleichBericht />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Umsatz-Bericht (bestehende Logik, in eigene Komponente extrahiert)
// ---------------------------------------------------------------------------

function UmsatzBericht() {
  const auth = getAuth()!

  const [preset, setPreset]       = useState<ZeitraumPreset>('monat')
  const [von, setVon]             = useState(() => berechneZeitraum('monat', heute()).von)
  const [bis, setBis]             = useState(() => berechneZeitraum('monat', heute()).bis)
  const [gruppierung, setGruppierung] = useState<BerichtGruppierung>('woche')
  const [kasseIds, setKasseIds]   = useState<string[]>([])
  const [nurZiel, setNurZiel]     = useState(false)
  const [zeitVon, setZeitVon]     = useState('')
  const [zeitBis, setZeitBis]     = useState('')
  const [geladenerFilter, setGeladenerFilter] = useState<{
    kasseIds:          string[]
    von:               string
    bis:               string
    nurZielrechnungen: boolean
    gruppierung:       BerichtGruppierung
    zeitVon?:          string
    zeitBis?:          string
  } | null>(null)

  /** Uhrzeit-Fenster zählt nur, wenn beide Felder gefüllt sind */
  const zeitFilterAktiv = zeitVon !== '' && zeitBis !== ''

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-umsatz', geladenerFilter],
    queryFn:  () => berichtApi.umsatz(geladenerFilter!),
    enabled:  geladenerFilter !== null,
  })

  function ladeBericht() {
    setGeladenerFilter({
      kasseIds, von, bis, nurZielrechnungen: nurZiel, gruppierung,
      ...(zeitFilterAktiv ? { zeitVon, zeitBis } : {}),
    })
  }

  function waehlePreset(p: ZeitraumPreset) {
    setPreset(p)
    if (p !== 'individuell') {
      const { von: v, bis: b } = berechneZeitraum(p, heute())
      setVon(v)
      setBis(b)
      setGruppierung(standardGruppierung(p))
    }
  }

  function toggleKasse(id: string) {
    setKasseIds(prev =>
      prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id]
    )
  }

  const kassenAnzeige = useMemo(() => auth.kassen.map(k => ({
    id:    k.id,
    label: k.bezeichnung ?? k.kassenId,
  })), [auth.kassen])

  const alleKassenGewaehlt = kasseIds.length === 0

  return (
    <div className="space-y-6">
      {/* Filter-Panel */}
      <div className="rounded-lg bg-panel shadow-sm border border-line p-4 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">
              Zeitraum
            </label>
            <div className="space-y-1">
              {ZEITRAUM_OPTIONEN.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => waehlePreset(opt.key)}
                  className={`w-full text-left px-3 py-1.5 rounded text-sm transition ${
                    preset === opt.key
                      ? 'bg-brand-50 text-brand-700 font-medium'
                      : 'text-ink hover:bg-panel-2'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">
                Datum
              </label>
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink-muted w-6">Von</span>
                  <input
                    type="date"
                    value={von}
                    max={bis}
                    onChange={(e) => { setVon(e.target.value); setPreset('individuell') }}
                    className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink-muted w-6">Bis</span>
                  <input
                    type="date"
                    value={bis}
                    min={von}
                    max={heute()}
                    onChange={(e) => { setBis(e.target.value); setPreset('individuell') }}
                    className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
                  />
                </div>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">
                Gruppierung
              </label>
              <div className="flex gap-1">
                {(['tag', 'woche', 'monat'] as BerichtGruppierung[]).map(g => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGruppierung(g)}
                    className={`flex-1 px-2 py-1.5 rounded text-xs font-medium border transition ${
                      gruppierung === g
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'text-ink-muted border-line-strong hover:bg-panel-2'
                    }`}
                  >
                    {g === 'tag' ? 'Tag' : g === 'woche' ? 'Woche' : 'Monat'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {kassenAnzeige.length > 1 && (
              <div>
                <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">
                  Kasse
                </label>
                <div className="space-y-1">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={alleKassenGewaehlt} onChange={() => setKasseIds([])} className="rounded" />
                    <span className={alleKassenGewaehlt ? 'font-medium text-ink' : 'text-ink-muted'}>Alle Kassen</span>
                  </label>
                  {kassenAnzeige.map(k => (
                    <label key={k.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input type="checkbox" checked={kasseIds.includes(k.id)} onChange={() => toggleKasse(k.id)} className="rounded" />
                      <span className={kasseIds.includes(k.id) ? 'font-medium text-ink' : 'text-ink-muted'}>{k.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Uhrzeit</label>
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  value={zeitVon}
                  onChange={(e) => setZeitVon(e.target.value)}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
                />
                <span className="text-xs text-ink-muted">bis</span>
                <input
                  type="time"
                  value={zeitBis}
                  onChange={(e) => setZeitBis(e.target.value)}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
                />
                {(zeitVon || zeitBis) && (
                  <button
                    type="button"
                    onClick={() => { setZeitVon(''); setZeitBis('') }}
                    title="Uhrzeit-Filter zurücksetzen"
                    className="text-ink-muted hover:text-ink text-sm px-1"
                  >
                    ✕
                  </button>
                )}
              </div>
              <p className="mt-1 text-[11px] text-ink-muted">
                {zeitFilterAktiv
                  ? (zeitVon <= zeitBis
                      ? `Nur Belege von ${zeitVon} bis ${zeitBis} Uhr`
                      : `Nur Belege von ${zeitVon} bis ${zeitBis} Uhr (über Mitternacht)`)
                  : 'Beide Felder füllen, um nach Tageszeit zu filtern'}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Filter</label>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={nurZiel} onChange={(e) => setNurZiel(e.target.checked)} className="rounded" />
                <span>Nur Zielrechnungen</span>
              </label>
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-line flex items-center justify-between gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => berichtApi.buchungsjournalDownload({ kasseIds, von, bis })}
            className="text-xs text-ink-muted hover:text-brand-700 underline underline-offset-2"
          >
            Buchungsjournal exportieren (DATEV/BMD)
          </button>
          <Button onClick={ladeBericht} loading={isLoading}>Bericht laden</Button>
        </div>
      </div>

      {isError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error instanceof Error ? error.message : 'Fehler beim Laden'}
        </div>
      )}
      {data && <BerichtErgebnis data={data} gruppierung={geladenerFilter!.gruppierung} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Artikel-Bericht
// ---------------------------------------------------------------------------

function ArtikelBericht() {
  const auth = getAuth()!

  const [preset, setPreset] = useState<ZeitraumPreset>('monat')
  const [von, setVon]       = useState(() => berechneZeitraum('monat', heute()).von)
  const [bis, setBis]       = useState(() => berechneZeitraum('monat', heute()).bis)
  const [kasseIds, setKasseIds] = useState<string[]>([])
  const [geladenerFilter, setGeladenerFilter] = useState<{
    kasseIds: string[]; von: string; bis: string
  } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-artikel', geladenerFilter],
    queryFn:  () => berichtApi.artikel(geladenerFilter!),
    enabled:  geladenerFilter !== null,
  })

  function ladeBericht() {
    setGeladenerFilter({ kasseIds, von, bis })
  }

  function waehlePreset(p: ZeitraumPreset) {
    setPreset(p)
    if (p !== 'individuell') {
      const { von: v, bis: b } = berechneZeitraum(p, heute())
      setVon(v)
      setBis(b)
    }
  }

  function toggleKasse(id: string) {
    setKasseIds(prev => prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id])
  }

  const kassenAnzeige = useMemo(() => auth.kassen.map(k => ({
    id: k.id, label: k.bezeichnung ?? k.kassenId,
  })), [auth.kassen])
  const alleKassenGewaehlt = kasseIds.length === 0

  return (
    <div className="space-y-6">
      <div className="rounded-lg bg-panel shadow-sm border border-line p-4 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Zeitraum</label>
            <div className="space-y-1">
              {ZEITRAUM_OPTIONEN.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => waehlePreset(opt.key)}
                  className={`w-full text-left px-3 py-1.5 rounded text-sm transition ${
                    preset === opt.key ? 'bg-brand-50 text-brand-700 font-medium' : 'text-ink hover:bg-panel-2'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Datum</label>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Von</span>
                <input
                  type="date" value={von} max={bis}
                  onChange={(e) => { setVon(e.target.value); setPreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Bis</span>
                <input
                  type="date" value={bis} min={von} max={heute()}
                  onChange={(e) => { setBis(e.target.value); setPreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
                />
              </div>
            </div>
          </div>

          {kassenAnzeige.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Kasse</label>
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={alleKassenGewaehlt} onChange={() => setKasseIds([])} className="rounded" />
                  <span className={alleKassenGewaehlt ? 'font-medium text-ink' : 'text-ink-muted'}>Alle Kassen</span>
                </label>
                {kassenAnzeige.map(k => (
                  <label key={k.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={kasseIds.includes(k.id)} onChange={() => toggleKasse(k.id)} className="rounded" />
                    <span className={kasseIds.includes(k.id) ? 'font-medium text-ink' : 'text-ink-muted'}>{k.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-line flex justify-end">
          <Button onClick={ladeBericht} loading={isLoading}>Bericht laden</Button>
        </div>
      </div>

      {isError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error instanceof Error ? error.message : 'Fehler beim Laden'}
        </div>
      )}
      {data && <ArtikelBerichtTabelle data={data} />}
    </div>
  )
}

function ArtikelBerichtTabelle({ data }: { data: ArtikelBerichtResponse }) {
  if (data.zeilen.length === 0) {
    return (
      <div className="rounded-lg bg-panel shadow-sm border border-line p-8 text-center text-sm text-ink-muted">
        Keine Belege im gewählten Zeitraum.
      </div>
    )
  }

  const gesamtUmsatz = data.zeilen.reduce((s, z) => s + z.umsatzCent, 0)
  const gesamtMenge  = data.zeilen.reduce((s, z) => s + z.mengeSumme, 0)

  return (
    <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
      <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink">
          {data.zeilen.length} Artikel ({formatDatumAnzeige(data.von)} – {formatDatumAnzeige(data.bis)})
        </h2>
        <ExportButtons
          dateiBasis={`bericht-artikel_${data.von}_${data.bis}`}
            titel="Artikel-Bericht"
            kassen={kassenText(data.kasseIds)}
            zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
          zeilen={() => {
          const kopfzeile = ['Rang', 'Artikel', 'Menge', 'Umsatz (€)', 'Anteil (%)']
          const datenzeilen = data.zeilen.map((z, i) => [
            String(i + 1),
            z.bezeichnung,
            String(z.mengeSumme),
            centZuEuro(z.umsatzCent),
            gesamtUmsatz !== 0 ? String(Math.round(Math.abs(z.umsatzCent / gesamtUmsatz) * 100)) : '0',
          ])
          const fusszeile = ['', 'Gesamt', String(gesamtMenge), centZuEuro(gesamtUmsatz), '100']
            return [kopfzeile, ...datenzeilen, fusszeile]
          }}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted border-b border-line">
            <tr>
              <th className="px-4 py-2 font-semibold">#</th>
              <th className="px-4 py-2 font-semibold">Artikel</th>
              <th className="px-4 py-2 font-semibold text-right">Menge</th>
              <th className="px-4 py-2 font-semibold text-right">Umsatz</th>
              <th className="px-4 py-2 font-semibold text-right">Anteil</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.zeilen.map((z, i) => (
              <tr key={z.bezeichnung} className="hover:bg-panel-2">
                <td className="px-4 py-2 text-ink-subtle font-mono text-xs">{i + 1}</td>
                <td className="px-4 py-2 text-ink">{z.bezeichnung}</td>
                <td className="px-4 py-2 text-right font-mono text-ink">{z.mengeSumme}</td>
                <td className="px-4 py-2 text-right font-mono font-semibold text-ink">
                  {formatPreis(z.umsatzCent)}
                </td>
                <td className="px-4 py-2 text-right text-ink-muted text-xs">
                  {gesamtUmsatz !== 0 ? `${Math.round(Math.abs(z.umsatzCent / gesamtUmsatz) * 100)} %` : ''}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line-strong bg-panel-2 font-semibold">
              <td className="px-4 py-2" colSpan={2}>Gesamt</td>
              <td className="px-4 py-2 text-right font-mono text-ink">{gesamtMenge}</td>
              <td className="px-4 py-2 text-right font-mono text-ink">{formatPreis(gesamtUmsatz)}</td>
              <td className="px-4 py-2 text-right text-ink-subtle text-xs">100 %</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Ergebnis-Darstellung
// ---------------------------------------------------------------------------

function BerichtErgebnis({ data, gruppierung }: { data: BerichtResponse; gruppierung: BerichtGruppierung }) {
  if (data.zeilen.length === 0) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg bg-panel shadow-sm border border-line p-8 text-center text-sm text-ink-muted">
          Keine Belege im gewählten Zeitraum.
        </div>
        <RechnungenOhneBeleg data={data} />
      </div>
    )
  }

  const g = data.gesamt

  /** Export-Zeilen (CSV und Excel teilen sich dieselbe Struktur) */
  const umsatzExportZeilen = (): string[][] => {
    const kopf = ['Periode', 'Belege', 'Stornos', 'Umsatz (€)', 'Bar (€)', 'Karte (€)', 'Sonstige (€)', 'Zielrechnungen (€)', 'Ziel-Belege']
    const daten = data.zeilen.map(z => [
      z.periode,
      String(z.anzahlBelege),
      String(z.anzahlStornos),
      centZuEuro(z.umsatzCent),
      centZuEuro(z.barCent),
      centZuEuro(z.karteCent),
      centZuEuro(z.sonstigCent),
      centZuEuro(z.zielCent),
      String(z.anzahlZielrechnungen),
    ])
    const fuss = [
      'Gesamt',
      String(g.anzahlBelege),
      String(g.anzahlStornos),
      centZuEuro(g.umsatzCent),
      centZuEuro(g.barCent),
      centZuEuro(g.karteCent),
      centZuEuro(g.sonstigCent),
      centZuEuro(g.zielCent),
      String(g.anzahlZielrechnungen),
    ]
    return [kopf, ...daten, fuss]
  }

  return (
    <div className="space-y-4">
      {/* Kennzahlen-Kacheln */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Kachel
          label="Netto-Umsatz"
          wert={formatPreis(g.umsatzCent)}
          sub={`${g.anzahlBelege} Belege${g.anzahlStornos > 0 ? `, ${g.anzahlStornos} Stornos` : ''}`}
          hervor
        />
        <Kachel label="Bar"      wert={formatPreis(g.barCent)}      sub={pct(g.barCent,      g.umsatzCent)} />
        <Kachel label="Karte"    wert={formatPreis(g.karteCent)}    sub={pct(g.karteCent,    g.umsatzCent)} />
        <Kachel label="Sonstige" wert={formatPreis(g.sonstigCent)}  sub={pct(g.sonstigCent,  g.umsatzCent)} />
        <Kachel
          label="davon Zielrechnungen"
          wert={formatPreis(g.zielCent)}
          sub={g.anzahlZielrechnungen > 0
            ? `${g.anzahlZielrechnungen} Beleg${g.anzahlZielrechnungen === 1 ? '' : 'e'} · ${pct(g.zielCent, g.umsatzCent)}`
            : 'keine'}
        />
      </div>

      {/* Balkendiagramm */}
      <UmsatzBalkendiagramm data={data} />

      {/* Tabelle */}
      <div className="rounded-lg bg-panel shadow-sm border border-line overflow-x-auto">
        <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">
            {data.zeilen.length} {gruppierung === 'tag' ? 'Tage' : gruppierung === 'woche' ? 'Wochen' : 'Monate'}
            {' '}({formatDatumAnzeige(data.von)} – {formatDatumAnzeige(data.bis)})
          </h2>
          <ExportButtons
            dateiBasis={`bericht-umsatz_${data.von}_${data.bis}`}
            titel="Umsatzbericht"
            kassen={kassenText(data.kasseIds)}
            zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
            zeilen={umsatzExportZeilen}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted border-b border-line">
              <tr>
                <th className="px-4 py-2 font-semibold">Periode</th>
                <th className="px-4 py-2 font-semibold text-right">Belege</th>
                <th className="px-4 py-2 font-semibold text-right">Stornos</th>
                <th className="px-4 py-2 font-semibold text-right">Umsatz</th>
                <th className="px-4 py-2 font-semibold text-right">Bar</th>
                <th className="px-4 py-2 font-semibold text-right">Karte</th>
                {g.sonstigCent !== 0 && (
                  <th className="px-4 py-2 font-semibold text-right">Sonstig</th>
                )}
                {g.zielCent !== 0 && (
                  <th className="px-4 py-2 font-semibold text-right">Ziel</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.zeilen.map((z) => (
                <tr key={z.periode} className="hover:bg-panel-2">
                  <td className="px-4 py-2 font-medium text-ink">{z.periode}</td>
                  <td className="px-4 py-2 text-right text-ink">{z.anzahlBelege}</td>
                  <td className={`px-4 py-2 text-right ${z.anzahlStornos > 0 ? 'text-red-600' : 'text-ink-subtle'}`}>
                    {z.anzahlStornos > 0 ? z.anzahlStornos : '—'}
                  </td>
                  <td className="px-4 py-2 text-right font-mono font-semibold text-ink">
                    {formatPreis(z.umsatzCent)}
                  </td>
                  <td className="px-4 py-2 text-right font-mono text-ink">
                    {z.barCent !== 0 ? formatPreis(z.barCent) : '—'}
                  </td>
                  <td className="px-4 py-2 text-right font-mono text-ink">
                    {z.karteCent !== 0 ? formatPreis(z.karteCent) : '—'}
                  </td>
                  {g.sonstigCent !== 0 && (
                    <td className="px-4 py-2 text-right font-mono text-ink">
                      {z.sonstigCent !== 0 ? formatPreis(z.sonstigCent) : '—'}
                    </td>
                  )}
                  {g.zielCent !== 0 && (
                    <td className="px-4 py-2 text-right font-mono text-ink" title={`${z.anzahlZielrechnungen} Zielrechnung(en)`}>
                      {z.zielCent !== 0 ? formatPreis(z.zielCent) : '—'}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-line-strong bg-panel-2 font-semibold">
                <td className="px-4 py-2 text-ink">Gesamt</td>
                <td className="px-4 py-2 text-right text-ink">{g.anzahlBelege}</td>
                <td className={`px-4 py-2 text-right ${g.anzahlStornos > 0 ? 'text-red-600' : 'text-ink-subtle'}`}>
                  {g.anzahlStornos > 0 ? g.anzahlStornos : '—'}
                </td>
                <td className="px-4 py-2 text-right font-mono text-ink">
                  {formatPreis(g.umsatzCent)}
                </td>
                <td className="px-4 py-2 text-right font-mono text-ink">
                  {g.barCent !== 0 ? formatPreis(g.barCent) : '—'}
                </td>
                <td className="px-4 py-2 text-right font-mono text-ink">
                  {g.karteCent !== 0 ? formatPreis(g.karteCent) : '—'}
                </td>
                {g.sonstigCent !== 0 && (
                  <td className="px-4 py-2 text-right font-mono text-ink">
                    {formatPreis(g.sonstigCent)}
                  </td>
                )}
                {g.zielCent !== 0 && (
                  <td className="px-4 py-2 text-right font-mono text-ink">
                    {formatPreis(g.zielCent)}
                  </td>
                )}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* USt-Aufteilung */}
      {g.mwst.length > 0 && (
        <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
          <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">USt-Aufteilung</h2>
            <ExportButtons
              dateiBasis={`bericht-ust_${data.von}_${data.bis}`}
            titel="USt-Aufteilung"
            kassen={kassenText(data.kasseIds)}
            zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
              zeilen={() => {
              const kopfzeile = ['Steuersatz', 'Brutto (€)', 'Netto (€)', 'USt (€)']
              const datenzeilen = g.mwst.map(z => [
                z.label,
                centZuEuro(z.bruttoCent),
                centZuEuro(z.nettoCent),
                centZuEuro(z.ustCent),
              ])
              // Gesamtsumme über alle Steuersätze (wie in der Bildschirm-Tabelle)
              const fusszeile = [
                'Gesamt',
                centZuEuro(g.mwst.reduce((s, z) => s + z.bruttoCent, 0)),
                centZuEuro(g.mwst.reduce((s, z) => s + z.nettoCent, 0)),
                centZuEuro(g.mwst.reduce((s, z) => s + z.ustCent, 0)),
              ]
                return [kopfzeile, ...datenzeilen, ...(g.mwst.length > 1 ? [fusszeile] : [])]
              }}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-4 py-2 font-semibold">Steuersatz</th>
                  <th className="px-4 py-2 font-semibold text-right">Brutto</th>
                  <th className="px-4 py-2 font-semibold text-right">Netto</th>
                  <th className="px-4 py-2 font-semibold text-right">USt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {g.mwst.map((z) => (
                  <tr key={z.satzKey}>
                    <td className="px-4 py-2 text-ink">{z.label}</td>
                    <td className="px-4 py-2 text-right font-mono text-ink">{formatPreis(z.bruttoCent)}</td>
                    <td className="px-4 py-2 text-right font-mono text-ink-muted">{formatPreis(z.nettoCent)}</td>
                    <td className="px-4 py-2 text-right font-mono text-ink-muted">{formatPreis(z.ustCent)}</td>
                  </tr>
                ))}
                {g.mwst.length > 1 && (
                  <tr className="border-t-2 border-line-strong font-semibold bg-panel-2">
                    <td className="px-4 py-2 text-ink">Gesamt</td>
                    <td className="px-4 py-2 text-right font-mono text-ink">
                      {formatPreis(g.mwst.reduce((s, z) => s + z.bruttoCent, 0))}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-ink">
                      {formatPreis(g.mwst.reduce((s, z) => s + z.nettoCent, 0))}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-ink">
                      {formatPreis(g.mwst.reduce((s, z) => s + z.ustCent, 0))}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <RechnungenOhneBeleg data={data} />
    </div>
  )
}

/**
 * Rechnungen aus dem Angebotszweig: haben keinen Kassenbeleg und stehen deshalb nicht im Umsatz darüber (der muss zum
 * Tagesabschluss passen), gehören aber zum Umsatz des Betriebs.
 */
function RechnungenOhneBeleg({ data }: { data: BerichtResponse }) {
  const r = data.rechnungen
  if (!r || r.buchungen.length === 0) return null
  const datum = (iso: string) => new Date(iso).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })

  return (
    <div className="rounded-lg bg-panel shadow-sm border border-line" data-testid="bericht-rechnungen">
      <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Rechnungen ohne Kassenbeleg</h2>
          <p className="text-xs text-ink-muted">Aus Angeboten und Wartungsverträgen. Nicht im Kassenumsatz enthalten.</p>
        </div>
        <ExportButtons
          dateiBasis={`bericht-rechnungen_${data.von}_${data.bis}`}
          titel="Rechnungen ohne Kassenbeleg"
          kassen={kassenText(data.kasseIds)}
          zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
          zeilen={() => [
            ['Datum', 'Nummer', 'Kunde', 'Brutto (€)', 'Netto (€)', 'USt (€)'],
            ...r.buchungen.map(b => [
              datum(b.datum), b.nummer, b.kunde ?? '', centZuEuro(b.bruttoCent), centZuEuro(b.nettoCent), centZuEuro(b.ustCent),
            ]),
            ['Gesamt', '', '', centZuEuro(r.bruttoCent), centZuEuro(r.nettoCent), centZuEuro(r.ustCent)],
          ]}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-ink-muted">
            <tr>
              <th className="px-4 py-2 font-semibold">Datum</th>
              <th className="px-4 py-2 font-semibold">Nummer</th>
              <th className="px-4 py-2 font-semibold">Kunde</th>
              <th className="px-4 py-2 font-semibold text-right">Brutto</th>
              <th className="px-4 py-2 font-semibold text-right">Netto</th>
              <th className="px-4 py-2 font-semibold text-right">USt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {r.buchungen.map(b => (
              <tr key={b.nummer} className={b.art === 'storno' ? 'text-red-700' : 'text-ink'}>
                <td className="px-4 py-2">{datum(b.datum)}</td>
                <td className="px-4 py-2 font-mono">{b.nummer}</td>
                <td className="px-4 py-2">{b.kunde ?? '–'}</td>
                <td className="px-4 py-2 text-right font-mono">{formatPreis(b.bruttoCent)}</td>
                <td className="px-4 py-2 text-right font-mono">{formatPreis(b.nettoCent)}</td>
                <td className="px-4 py-2 text-right font-mono">{formatPreis(b.ustCent)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {r.mwst.length > 1 && r.mwst.map(z => (
              <tr key={z.satzKey} className="text-ink-muted">
                <td className="px-4 py-1" colSpan={3}>davon {z.label}</td>
                <td className="px-4 py-1 text-right font-mono">{formatPreis(z.bruttoCent)}</td>
                <td className="px-4 py-1 text-right font-mono">{formatPreis(z.nettoCent)}</td>
                <td className="px-4 py-1 text-right font-mono">{formatPreis(z.ustCent)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-line-strong bg-panel-2 font-semibold text-ink">
              <td className="px-4 py-2" colSpan={3}>Gesamt</td>
              <td className="px-4 py-2 text-right font-mono">{formatPreis(r.bruttoCent)}</td>
              <td className="px-4 py-2 text-right font-mono">{formatPreis(r.nettoCent)}</td>
              <td className="px-4 py-2 text-right font-mono">{formatPreis(r.ustCent)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Hilfs-Komponenten
// ---------------------------------------------------------------------------

function Kachel({ label, wert, sub, hervor }: {
  label:  string
  wert:   string
  sub?:   string
  hervor?: boolean
}) {
  return (
    <div className={`rounded-lg border p-4 ${hervor ? 'bg-brand-50 border-brand-200' : 'bg-panel border-line'} shadow-sm`}>
      <p className="text-xs text-ink-muted">{label}</p>
      <p className={`font-mono font-semibold text-xl mt-1 ${hervor ? 'text-brand-700' : 'text-ink'}`}>
        {wert}
      </p>
      {sub && <p className="text-xs text-ink-subtle mt-0.5">{sub}</p>}
    </div>
  )
}

function pct(teil: number, gesamt: number): string {
  if (gesamt === 0) return ''
  return `${Math.round(Math.abs(teil / gesamt) * 100)} %`
}

function formatDatumAnzeige(datum: string): string {
  const [y, m, d] = datum.split('-')
  return `${d}.${m}.${y}`
}

// ---------------------------------------------------------------------------
// CSV-Export-Hilfsfunktionen
// ---------------------------------------------------------------------------

function centZuEuro(cent: number): string {
  return (cent / 100).toFixed(2).replace('.', ',')
}

function escapeCsvCell(v: string): string {
  if (v.includes(';') || v.includes('"') || v.includes('\n')) {
    return `"${v.replace(/"/g, '""')}"`
  }
  return v
}

function csvHerunterladen(dateiname: string, zeilen: string[][]): void {
  // BOM damit Excel in DE/AT direkt korrekt öffnet
  const inhalt = '﻿' + zeilen
    .map(z => z.map(escapeCsvCell).join(';'))
    .join('\r\n')
  const blob = new Blob([inhalt], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = dateiname
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/**
 * Echte .xlsx-Datei aus denselben Zeilen wie der CSV-Export. xlsx wird dynamisch
 * geladen (~1 MB), damit die Bibliothek nicht im Initial-Bundle landet.
 * Beträge kommen als ZAHL in die Datei (nicht als Text) — sonst kann Excel
 * nicht damit rechnen; das ist der eigentliche Vorteil gegenüber CSV.
 */
async function excelHerunterladen(dateiname: string, zeilen: string[][], blattName = 'Bericht'): Promise<void> {
  const XLSX = await import('xlsx')
  const daten = zeilen.map((zeile, idx) => idx === 0 ? zeile : zeile.map(zelle => {
    // "1.234,56" → 1234.56 (deutsches Format aus centZuEuro)
    const zahl = /^-?[\d.]+,\d{2}$/.test(zelle)
      ? Number(zelle.replace(/\./g, '').replace(',', '.'))
      : /^-?\d+$/.test(zelle) ? Number(zelle) : null
    return zahl === null || Number.isNaN(zahl) ? zelle : zahl
  }))
  const ws = XLSX.utils.aoa_to_sheet(daten)
  // Spaltenbreiten grob an den Inhalten ausrichten
  ws['!cols'] = (zeilen[0] ?? []).map((_, i) => ({
    wch: Math.min(28, Math.max(10, ...zeilen.map(z => (z[i] ?? '').length + 2))),
  }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, blattName)
  XLSX.writeFile(wb, dateiname)
}

/** Bon drucken + PDF — aus denselben Tabellenzeilen wie der CSV-Export. */
/** Klartext der Kassen, die ein Bericht umfasst (leer = alle): 'Name [ID]' — damit im Ausdruck eindeutig steht, welche Kasse gemeint ist. */
function kassenText(ids: string[] | undefined): string {
  const alle = getAuth()?.kassen ?? []
  const name = (k: { bezeichnung: string | null; kassenId: string }) => k.bezeichnung ? `${k.bezeichnung} [${k.kassenId}]` : k.kassenId
  const gewaehlt = ids && ids.length > 0 ? ids : alle.map(k => k.id)
  const namen = gewaehlt.map(id => { const k = alle.find(x => x.id === id); return k ? name(k) : id })
  return gewaehlt.length === alle.length && alle.length > 1 ? `Alle Kassen: ${namen.join(', ')}` : namen.join(', ')
}

function DruckenButtons({ dateiBasis, titel, zeitraum, kassen, zeilen }: {
  dateiBasis: string
  titel:      string
  zeitraum?:  string
  /** Kasse(n), die der Bericht umfasst — steht im Kopf von Bon und PDF */
  kassen?:    string
  zeilen:     () => string[][]
}) {
  const [druckt, setDruckt]   = useState(false)
  const [pdfLaeuft, setPdf]   = useState(false)
  const [meldung, setMeldung] = useState<{ ok: boolean; text: string } | null>(null)
  const kasseId = getKasseIdentity()?.kasseId
  // Eigener Berichte-Drucker (je Gerät gemerkt, oben auf der Seite wählbar), unabhängig vom Kassen-Bondrucker
  const abrDrucker = useAbrechnungsDrucker('berichte')

  const drucken = async () => {
    if (!kasseId) { setMeldung({ ok: false, text: 'Keine Kasse gewählt' }); return }
    setDruckt(true); setMeldung(null)
    try {
      await berichtApi.drucken({ kasseId, ...(abrDrucker.druckerId ? { druckerId: abrDrucker.druckerId } : {}), titel, ...(zeitraum ? { zeitraum } : {}), ...(kassen ? { kassen } : {}), zeilen: zeilen() })
      setMeldung({ ok: true, text: 'Gedruckt' })
    } catch (err) {
      setMeldung({ ok: false, text: err instanceof Error ? err.message : 'Druck fehlgeschlagen' })
    } finally {
      setDruckt(false)
    }
  }
  const pdf = async () => {
    setPdf(true); setMeldung(null)
    try {
      await downloadBerichtPdf(titel, zeitraum, getAuth()?.mandant.firmenname ?? '', zeilen(), `${dateiBasis}.pdf`, kassen)
    } finally {
      setPdf(false)
    }
  }
  // Direkt am Bildschirm ansehen (statt Download): dasselbe PDF in einem Fenster
  const [vorschauUrl, setVorschauUrl] = useState<string | null>(null)
  const [vorschauLaeuft, setVorschauLaeuft] = useState(false)
  const vorschau = async () => {
    setVorschauLaeuft(true); setMeldung(null)
    try {
      setVorschauUrl(await berichtPdfVorschauUrl(titel, zeitraum, getAuth()?.mandant.firmenname ?? '', zeilen(), kassen))
    } catch (err) {
      setMeldung({ ok: false, text: err instanceof Error ? err.message : 'Vorschau fehlgeschlagen' })
    } finally {
      setVorschauLaeuft(false)
    }
  }
  const schliesseVorschau = () => {
    if (vorschauUrl) URL.revokeObjectURL(vorschauUrl)
    setVorschauUrl(null)
  }

  return (
    <>
      <button
        type="button"
        disabled={vorschauLaeuft}
        onClick={vorschau}
        data-testid="bericht-ansehen"
        className="text-xs font-medium text-brand-700 hover:underline disabled:opacity-50"
      >
        {vorschauLaeuft ? 'Wird erzeugt …' : 'Ansehen'}
      </button>
      <PdfVorschauModal url={vorschauUrl} titel={titel} dateiname={`${dateiBasis}.pdf`} onClose={schliesseVorschau} />
      <button
        type="button"
        disabled={druckt}
        onClick={drucken}
        className="text-xs font-medium text-ink hover:underline disabled:opacity-50"
      >
        {druckt ? 'Druckt …' : 'Bon drucken'}
      </button>
      <button
        type="button"
        disabled={pdfLaeuft}
        onClick={pdf}
        className="text-xs font-medium text-red-700 hover:text-red-800 hover:underline disabled:opacity-50"
      >
        {pdfLaeuft ? 'PDF wird erzeugt …' : 'PDF'}
      </button>
      {meldung && (
        <span className={`text-xs ${meldung.ok ? 'text-emerald-700' : 'text-red-700'}`}>{meldung.text}</span>
      )}
    </>
  )
}

function ExportButtons({ dateiBasis, zeilen, titel, zeitraum, kassen }: {
  /** Dateiname ohne Endung — CSV und Excel hängen sie selbst an */
  dateiBasis: string
  zeilen: () => string[][]
  /** Titel für Bon und PDF */
  titel: string
  zeitraum?: string
  kassen?: string
}) {
  const [laeuft, setLaeuft] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-3">
      <DruckenButtons dateiBasis={dateiBasis} titel={titel} {...(zeitraum ? { zeitraum } : {})} {...(kassen ? { kassen } : {})} zeilen={zeilen} />
      <button
        type="button"
        onClick={() => csvHerunterladen(`${dateiBasis}.csv`, zeilen())}
        className="text-xs font-medium text-brand-600 hover:text-brand-700 hover:underline"
      >
        CSV exportieren
      </button>
      <button
        type="button"
        disabled={laeuft}
        onClick={async () => {
          setLaeuft(true)
          try { await excelHerunterladen(`${dateiBasis}.xlsx`, zeilen()) }
          finally { setLaeuft(false) }
        }}
        className="text-xs font-medium text-emerald-700 hover:text-emerald-800 hover:underline disabled:opacity-50"
      >
        {laeuft ? 'Excel wird erzeugt …' : 'Excel exportieren'}
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Gemeinsamer Filter-Block (Zeitraum + optionale Kasse) — wiederverwendet
// ---------------------------------------------------------------------------

function FilterPanel({
  preset, onPreset, von, onVon, bis, onBis,
  kasseIds, onToggleKasse,
  isLoading, onLaden,
  children,
}: {
  preset: ZeitraumPreset
  onPreset: (p: ZeitraumPreset) => void
  von: string
  onVon: (v: string) => void
  bis: string
  onBis: (v: string) => void
  kasseIds: string[]
  onToggleKasse: (id: string) => void
  isLoading: boolean
  onLaden: () => void
  children?: React.ReactNode
}) {
  const auth = getAuth()!
  const kassenAnzeige = useMemo(() => auth.kassen.map(k => ({
    id: k.id, label: k.bezeichnung ?? k.kassenId,
  })), [auth.kassen])
  const alleKassenGewaehlt = kasseIds.length === 0

  return (
    <div className="rounded-lg bg-panel shadow-sm border border-line p-4 space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Zeitraum</label>
          <div className="space-y-1">
            {ZEITRAUM_OPTIONEN.map(opt => (
              <button key={opt.key} type="button" onClick={() => onPreset(opt.key)}
                className={`w-full text-left px-3 py-1.5 rounded text-sm transition ${
                  preset === opt.key ? 'bg-brand-50 text-brand-700 font-medium' : 'text-ink hover:bg-panel-2'
                }`}>
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Datum</label>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Von</span>
                <input type="date" value={von} max={bis}
                  onChange={e => { onVon(e.target.value); onPreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none" />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Bis</span>
                <input type="date" value={bis} min={von} max={heute()}
                  onChange={e => { onBis(e.target.value); onPreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none" />
              </div>
            </div>
          </div>
          {children}
        </div>

        {kassenAnzeige.length > 1 && (
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Kasse</label>
            <div className="space-y-1">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={alleKassenGewaehlt} onChange={() => { for (const k of kassenAnzeige) onToggleKasse(k.id); }} className="rounded" />
                <span className={alleKassenGewaehlt ? 'font-medium text-ink' : 'text-ink-muted'}>Alle Kassen</span>
              </label>
              {kassenAnzeige.map(k => (
                <label key={k.id} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={kasseIds.includes(k.id)} onChange={() => onToggleKasse(k.id)} className="rounded" />
                  <span className={kasseIds.includes(k.id) ? 'font-medium text-ink' : 'text-ink-muted'}>{k.label}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="pt-2 border-t border-line flex justify-end">
        <Button onClick={onLaden} loading={isLoading}>Bericht laden</Button>
      </div>
    </div>
  )
}

function useFilterState(initialPreset: ZeitraumPreset = 'monat') {
  const [preset, setPreset]   = useState<ZeitraumPreset>(initialPreset)
  const [von, setVon]         = useState(() => berechneZeitraum(initialPreset, heute()).von)
  const [bis, setBis]         = useState(() => berechneZeitraum(initialPreset, heute()).bis)
  const [kasseIds, setKasseIds] = useState<string[]>([])

  function waehlePreset(p: ZeitraumPreset) {
    setPreset(p)
    if (p !== 'individuell') {
      const { von: v, bis: b } = berechneZeitraum(p, heute())
      setVon(v); setBis(b)
    }
  }
  function toggleKasse(id: string) {
    setKasseIds(prev => prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id])
  }

  return { preset, von, bis, kasseIds, waehlePreset, setVon, setBis, toggleKasse }
}

// ---------------------------------------------------------------------------
// Gesamtumsatz-Übersicht
// ---------------------------------------------------------------------------

function GesamtumsatzBericht() {
  const { preset, von, bis, kasseIds, waehlePreset, setVon, setBis, toggleKasse } = useFilterState()
  const [geladenerFilter, setGeladenerFilter] = useState<{ kasseIds: string[]; von: string; bis: string; gruppierung: 'monat' } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-gesamt', geladenerFilter],
    queryFn:  () => berichtApi.umsatz({ ...geladenerFilter!, gruppierung: 'monat', nurZielrechnungen: false }),
    enabled:  geladenerFilter !== null,
  })

  // Dieselbe Auswahl auch als Artikelauflistung (Hauptartikel, Menge und Umsatz) — nicht nur die Umsatzsummen
  const artikel = useQuery({
    queryKey: ['bericht-gesamt-artikel', geladenerFilter],
    queryFn:  () => berichtApi.artikel({ kasseIds: geladenerFilter!.kasseIds, von: geladenerFilter!.von, bis: geladenerFilter!.bis }),
    enabled:  geladenerFilter !== null,
  })

  return (
    <div className="space-y-6">
      <FilterPanel preset={preset} onPreset={waehlePreset} von={von} onVon={setVon} bis={bis} onBis={setBis}
        kasseIds={kasseIds} onToggleKasse={toggleKasse} isLoading={isLoading || artikel.isLoading}
        onLaden={() => setGeladenerFilter({ kasseIds, von, bis, gruppierung: 'monat' })} />

      {isError && <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error instanceof Error ? error.message : 'Fehler'}</div>}
      {data && <GesamtumsatzErgebnis data={data.gesamt} von={data.von} bis={data.bis} kasseIds={data.kasseIds} />}
      {data && <RechnungenOhneBeleg data={data} />}
      {data && artikel.isError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Artikelauflistung konnte nicht geladen werden: {artikel.error instanceof Error ? artikel.error.message : 'Fehler'}
        </div>
      )}
      {data && artikel.data && <ArtikelBerichtTabelle data={artikel.data} />}
    </div>
  )
}

function GesamtumsatzErgebnis({ data, von, bis, kasseIds }: { data: BerichtGesamt; von: string; bis: string; kasseIds: string[] }) {
  const avgBonCent = data.anzahlBelege > 0
    ? Math.round(data.umsatzCent / data.anzahlBelege)
    : 0
  const stornoPct = data.anzahlBelege > 0
    ? Math.round((data.anzahlStornos / data.anzahlBelege) * 100)
    : 0

  return (
    <div className="space-y-4">
      {/* Druck/Export mit allen Gesamtsummen (Abrechnung, Buchhaltung) */}
      <div className="flex justify-end items-center gap-3">
        <ExportButtons
          dateiBasis={`bericht-uebersicht_${von}_${bis}`}
          titel="Umsatz-Übersicht"
          kassen={kassenText(kasseIds)}
          zeitraum={`${formatDatumAnzeige(von)} – ${formatDatumAnzeige(bis)}`}
          zeilen={() => {
            const summe = (feld: 'bruttoCent' | 'nettoCent' | 'ustCent') => data.mwst.reduce((s, z) => s + z[feld], 0)
            return [
              ['Position', 'Brutto (€)', 'Netto (€)', 'USt (€)'],
              ...data.mwst.map(z => [z.label, centZuEuro(z.bruttoCent), centZuEuro(z.nettoCent), centZuEuro(z.ustCent)]),
              ['Gesamtumsatz', centZuEuro(data.umsatzCent), data.mwst.length > 0 ? centZuEuro(summe('nettoCent')) : '', data.mwst.length > 0 ? centZuEuro(summe('ustCent')) : ''],
              ['Barzahlung', centZuEuro(data.barCent), '', ''],
              ['Kartenzahlung', centZuEuro(data.karteCent), '', ''],
              ...(data.sonstigCent !== 0 ? [['Sonstige Zahlungen', centZuEuro(data.sonstigCent), '', '']] : []),
              ...(data.zielCent !== 0 ? [['davon Zielrechnungen', centZuEuro(data.zielCent), '', '']] : []),
              [`Belege: ${data.anzahlBelege}${data.anzahlStornos > 0 ? ` (davon Stornos: ${data.anzahlStornos})` : ''}`, '', '', ''],
            ]
          }}
        />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Kachel label="Gesamtumsatz"    wert={formatPreis(data.umsatzCent)}    sub={`${formatDatumAnzeige(von)} – ${formatDatumAnzeige(bis)}`} hervor />
        <Kachel label="Anzahl Belege"   wert={String(data.anzahlBelege)}       sub={data.anzahlStornos > 0 ? `${data.anzahlStornos} Stornos (${stornoPct} %)` : 'keine Stornos'} />
        <Kachel label="Ø Bon-Wert"      wert={formatPreis(avgBonCent)}         sub="pro Barzahlungsbeleg" />
        <Kachel label="Bar"             wert={formatPreis(data.barCent)}        sub={pct(data.barCent, data.umsatzCent)} />
      </div>

      {data.mwst.length > 0 && (
        <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
          <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">USt-Aufteilung</h2>
            <ExportButtons
              dateiBasis={`bericht-ust_${von}_${bis}`}
            titel="USt-Aufteilung"
            kassen={kassenText(kasseIds)}
            zeitraum={`${formatDatumAnzeige(von)} – ${formatDatumAnzeige(bis)}`}
              zeilen={() => {
              const kopfzeile = ['Steuersatz', 'Brutto (€)', 'Netto (€)', 'USt (€)', 'Anteil (%)']
              const datenzeilen = data.mwst.map(z => [
                z.label,
                centZuEuro(z.bruttoCent),
                centZuEuro(z.nettoCent),
                centZuEuro(z.ustCent),
                data.umsatzCent !== 0 ? String(Math.round(Math.abs(z.bruttoCent / data.umsatzCent) * 100)) : '0',
              ])
              // Gesamtsumme über alle Steuersätze
              const fusszeile = [
                'Gesamt',
                centZuEuro(data.mwst.reduce((s, z) => s + z.bruttoCent, 0)),
                centZuEuro(data.mwst.reduce((s, z) => s + z.nettoCent, 0)),
                centZuEuro(data.mwst.reduce((s, z) => s + z.ustCent, 0)),
                '100',
              ]
                return [kopfzeile, ...datenzeilen, ...(data.mwst.length > 1 ? [fusszeile] : [])]
              }}
            />
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-ink-muted">
              <tr>
                <th className="px-4 py-2 font-semibold">Steuersatz</th>
                <th className="px-4 py-2 font-semibold text-right">Brutto</th>
                <th className="px-4 py-2 font-semibold text-right">Netto</th>
                <th className="px-4 py-2 font-semibold text-right">USt</th>
                <th className="px-4 py-2 font-semibold text-right">Anteil</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.mwst.map(z => (
                <tr key={z.satzKey} className="hover:bg-panel-2">
                  <td className="px-4 py-2 text-ink">{z.label}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink">{formatPreis(z.bruttoCent)}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink-muted">{formatPreis(z.nettoCent)}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink-muted">{formatPreis(z.ustCent)}</td>
                  <td className="px-4 py-2 text-right text-ink-muted text-xs">{pct(z.bruttoCent, data.umsatzCent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Zahlungsart-Bericht
// ---------------------------------------------------------------------------

function ZahlungsartBericht() {
  const { preset, von, bis, kasseIds, waehlePreset, setVon, setBis, toggleKasse } = useFilterState()
  const [geladenerFilter, setGeladenerFilter] = useState<{ kasseIds: string[]; von: string; bis: string; gruppierung: BerichtGruppierung } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-zahlungsart', geladenerFilter],
    queryFn:  () => berichtApi.umsatz({ ...geladenerFilter!, nurZielrechnungen: false }),
    enabled:  geladenerFilter !== null,
  })

  return (
    <div className="space-y-6">
      <FilterPanel preset={preset} onPreset={waehlePreset} von={von} onVon={setVon} bis={bis} onBis={setBis}
        kasseIds={kasseIds} onToggleKasse={toggleKasse} isLoading={isLoading}
        onLaden={() => setGeladenerFilter({ kasseIds, von, bis, gruppierung: standardGruppierung(preset) })} />

      {isError && <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error instanceof Error ? error.message : 'Fehler'}</div>}
      {data && <ZahlungsartErgebnis data={data} />}
    </div>
  )
}

function ZahlungsartErgebnis({ data }: { data: BerichtResponse }) {
  const g = data.gesamt
  if (g.anzahlBelege === 0) {
    return <div className="rounded-lg bg-panel border border-line p-8 text-center text-sm text-ink-muted">Keine Belege im gewählten Zeitraum.</div>
  }

  const zahlarten = [
    { label: 'Barzahlung',  cent: g.barCent,     farbe: 'bg-green-500'  },
    { label: 'Kartenzahlung', cent: g.karteCent,  farbe: 'bg-blue-500'   },
    { label: 'Sonstige',    cent: g.sonstigCent,  farbe: 'bg-purple-500' },
  ].filter(z => z.cent !== 0)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {zahlarten.map(z => (
          <div key={z.label} className="rounded-lg border border-line bg-panel shadow-sm p-4">
            <div className="flex justify-between items-start mb-2">
              <p className="text-xs text-ink-muted">{z.label}</p>
              <span className="text-xs font-medium text-ink-muted">{pct(z.cent, g.umsatzCent)}</span>
            </div>
            <p className="font-mono font-semibold text-xl text-ink">{formatPreis(z.cent)}</p>
            <div className="mt-3 h-2 rounded-full bg-panel-2 overflow-hidden">
              <div
                className={`h-full rounded-full ${z.farbe}`}
                style={{ width: g.umsatzCent !== 0 ? `${Math.round(Math.abs(z.cent / g.umsatzCent) * 100)}%` : '0%' }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
        <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Verlauf ({formatDatumAnzeige(data.von)} – {formatDatumAnzeige(data.bis)})</h2>
          <ExportButtons
            dateiBasis={`bericht-zahlungsart_${data.von}_${data.bis}`}
            titel="Zahlungsarten"
            kassen={kassenText(data.kasseIds)}
            zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
            zeilen={() => {
            const kopfzeile = ['Periode', 'Bar (€)', 'Karte (€)', 'Sonstige (€)', 'Gesamt (€)']
            const datenzeilen = data.zeilen.map(z => [
              z.periode,
              centZuEuro(z.barCent),
              centZuEuro(z.karteCent),
              centZuEuro(z.sonstigCent),
              centZuEuro(z.umsatzCent),
            ])
            const fusszeile = [
              'Gesamt',
              centZuEuro(g.barCent),
              centZuEuro(g.karteCent),
              centZuEuro(g.sonstigCent),
              centZuEuro(g.umsatzCent),
            ]
              return [kopfzeile, ...datenzeilen, fusszeile]
            }}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted border-b border-line">
              <tr>
                <th className="px-4 py-2 font-semibold">Periode</th>
                <th className="px-4 py-2 font-semibold text-right">Bar</th>
                <th className="px-4 py-2 font-semibold text-right">Karte</th>
                {g.sonstigCent !== 0 && <th className="px-4 py-2 font-semibold text-right">Sonstige</th>}
                <th className="px-4 py-2 font-semibold text-right">Gesamt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.zeilen.map(z => (
                <tr key={z.periode} className="hover:bg-panel-2">
                  <td className="px-4 py-2 font-medium text-ink">{z.periode}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink">{z.barCent !== 0 ? formatPreis(z.barCent) : '—'}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink">{z.karteCent !== 0 ? formatPreis(z.karteCent) : '—'}</td>
                  {g.sonstigCent !== 0 && <td className="px-4 py-2 text-right font-mono text-ink">{z.sonstigCent !== 0 ? formatPreis(z.sonstigCent) : '—'}</td>}
                  <td className="px-4 py-2 text-right font-mono font-semibold text-ink">{formatPreis(z.umsatzCent)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-line-strong bg-panel-2 font-semibold">
                <td className="px-4 py-2 text-ink">Gesamt</td>
                <td className="px-4 py-2 text-right font-mono">{g.barCent !== 0 ? formatPreis(g.barCent) : '—'}</td>
                <td className="px-4 py-2 text-right font-mono">{g.karteCent !== 0 ? formatPreis(g.karteCent) : '—'}</td>
                {g.sonstigCent !== 0 && <td className="px-4 py-2 text-right font-mono">{formatPreis(g.sonstigCent)}</td>}
                <td className="px-4 py-2 text-right font-mono text-ink">{formatPreis(g.umsatzCent)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Warengruppen-Bericht
// ---------------------------------------------------------------------------

function WarengruppeBericht() {
  const { preset, von, bis, kasseIds, waehlePreset, setVon, setBis, toggleKasse } = useFilterState()
  const [geladenerFilter, setGeladenerFilter] = useState<{ kasseIds: string[]; von: string; bis: string } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-warengruppe', geladenerFilter],
    queryFn:  () => berichtApi.warengruppe(geladenerFilter!),
    enabled:  geladenerFilter !== null,
  })

  return (
    <div className="space-y-6">
      <FilterPanel preset={preset} onPreset={waehlePreset} von={von} onVon={setVon} bis={bis} onBis={setBis}
        kasseIds={kasseIds} onToggleKasse={toggleKasse} isLoading={isLoading}
        onLaden={() => setGeladenerFilter({ kasseIds, von, bis })} />

      {isError && <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error instanceof Error ? error.message : 'Fehler'}</div>}
      {data && <WarengruppeTabelle data={data} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Stunden-Bericht (Umsatz nach Tageszeit)
// ---------------------------------------------------------------------------

function StundenBericht() {
  const { preset, von, bis, kasseIds, waehlePreset, setVon, setBis, toggleKasse } = useFilterState()
  const [geladenerFilter, setGeladenerFilter] = useState<{ kasseIds: string[]; von: string; bis: string } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-stunden', geladenerFilter],
    queryFn:  () => berichtApi.stunden(geladenerFilter!),
    enabled:  geladenerFilter !== null,
  })

  return (
    <div className="space-y-6">
      <FilterPanel preset={preset} onPreset={waehlePreset} von={von} onVon={setVon} bis={bis} onBis={setBis}
        kasseIds={kasseIds} onToggleKasse={toggleKasse} isLoading={isLoading}
        onLaden={() => setGeladenerFilter({ kasseIds, von, bis })} />

      {isError && <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error instanceof Error ? error.message : 'Fehler'}</div>}
      {data && <StundenDiagramm data={data} />}
    </div>
  )
}

function StundenDiagramm({ data }: { data: StundenBerichtResponse }) {
  const maxUmsatz = Math.max(...data.zeilen.map(z => z.umsatzCent), 1)
  const gesamtUmsatz = data.gesamt.umsatzCent

  if (gesamtUmsatz === 0) {
    return (
      <div className="rounded-lg bg-panel shadow-sm border border-line p-8 text-center text-sm text-ink-muted">
        Keine Belege im gewählten Zeitraum.
      </div>
    )
  }

  // Geschäftszeiten ermitteln (erste/letzte Stunde mit Umsatz). Die Zeilen liegen auf der
  // Tagesachse — sie beginnt bei der Stunde des Tagesbeginns (06:00 → 6, 7, …, 23, 0, …, 5) —,
  // das Fenster wird deshalb nach POSITION geschnitten, nicht nach der Uhrzeit.
  const aktiveStunden = data.zeilen.filter(z => z.umsatzCent > 0)
  const ersteStelle  = aktiveStunden[0] ? data.zeilen.indexOf(aktiveStunden[0]) : 0
  const letzteStelle = aktiveStunden.length > 0 ? data.zeilen.indexOf(aktiveStunden[aktiveStunden.length - 1]!) : data.zeilen.length - 1
  // ±1 Stunde Puffer
  const von = Math.max(0, ersteStelle - 1)
  const bis = Math.min(data.zeilen.length - 1, letzteStelle + 1)
  const angezeigteZeilen = data.zeilen.slice(von, bis + 1)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Kachel label="Gesamtumsatz"  wert={formatPreis(gesamtUmsatz)}       sub={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`} hervor />
        <Kachel label="Anzahl Belege" wert={String(data.gesamt.anzahlBelege)} {...(data.gesamt.anzahlStornos > 0 ? { sub: `${data.gesamt.anzahlStornos} Stornos` } : {})} />
        <Kachel label="Spitzenstunde" wert={`${data.zeilen.reduce((best: StundenBerichtZeile, z: StundenBerichtZeile) => z.umsatzCent > best.umsatzCent ? z : best, data.zeilen[0]!).stunde}:00 Uhr`} sub={formatPreis(maxUmsatz)} />
        <Kachel label="Aktive Stunden" wert={String(aktiveStunden.length)} sub="Stunden mit Umsatz" />
      </div>

      <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
        <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">
            Umsatz nach Tageszeit ({formatDatumAnzeige(data.von)} – {formatDatumAnzeige(data.bis)})
          </h2>
          <ExportButtons
            dateiBasis={`bericht-stunden_${data.von}_${data.bis}`}
            titel="Umsatz nach Stunde"
            kassen={kassenText(data.kasseIds)}
            zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
            zeilen={() => {
            const kopfzeile = ['Stunde', 'Belege', 'Umsatz (€)', 'Bar (€)', 'Karte (€)']
            const datenzeilen = data.zeilen.map(z => [
              `${z.stunde}:00`,
              String(z.anzahlBelege),
              centZuEuro(z.umsatzCent),
              centZuEuro(z.barCent),
              centZuEuro(z.karteCent),
            ])
            const summe = (f: 'anzahlBelege' | 'umsatzCent' | 'barCent' | 'karteCent') => data.zeilen.reduce((s, z) => s + z[f], 0)
            const fusszeile = ['Gesamt', String(summe('anzahlBelege')), centZuEuro(summe('umsatzCent')), centZuEuro(summe('barCent')), centZuEuro(summe('karteCent'))]
              return [kopfzeile, ...datenzeilen, fusszeile]
            }}
          />
        </div>
        <div className="px-4 py-4 space-y-1.5">
          {angezeigteZeilen.map(z => {
            const balkenBreite = maxUmsatz > 0 ? Math.round((z.umsatzCent / maxUmsatz) * 100) : 0
            const istSpitze = z.umsatzCent === maxUmsatz && z.umsatzCent > 0
            return (
              <div key={z.stunde} className="flex items-center gap-3 group">
                <span className="text-xs font-mono text-ink-muted w-12 shrink-0 text-right">
                  {z.stunde.toString().padStart(2, '0')}:00
                </span>
                <div className="flex-1 h-6 bg-panel-2 rounded overflow-hidden">
                  <div
                    className={`h-full rounded transition-all ${istSpitze ? 'bg-brand-500' : 'bg-brand-300'}`}
                    style={{ width: `${balkenBreite}%` }}
                  />
                </div>
                <span className={`text-xs font-mono w-28 shrink-0 text-right ${z.umsatzCent > 0 ? 'text-ink font-semibold' : 'text-ink-subtle'}`}>
                  {z.umsatzCent > 0 ? formatPreis(z.umsatzCent) : '—'}
                </span>
                <span className="text-xs text-ink-subtle w-14 shrink-0 text-right">
                  {z.anzahlBelege > 0 ? `${z.anzahlBelege} Bel.` : ''}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* Detailtabelle */}
      <div className="rounded-lg bg-panel shadow-sm border border-line overflow-x-auto">
        <div className="px-4 py-3 bg-panel-2 border-b border-line">
          <h2 className="text-sm font-semibold text-ink">Stundendetails</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted border-b border-line">
              <tr>
                <th className="px-4 py-2 font-semibold">Stunde</th>
                <th className="px-4 py-2 font-semibold text-right">Belege</th>
                <th className="px-4 py-2 font-semibold text-right">Umsatz</th>
                <th className="px-4 py-2 font-semibold text-right">Bar</th>
                <th className="px-4 py-2 font-semibold text-right">Karte</th>
                <th className="px-4 py-2 font-semibold text-right">Anteil</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.zeilen.filter(z => z.umsatzCent > 0).map(z => (
                <tr key={z.stunde} className="hover:bg-panel-2">
                  <td className="px-4 py-2 font-medium text-ink font-mono">
                    {z.stunde.toString().padStart(2, '0')}:00–{(z.stunde + 1).toString().padStart(2, '0')}:00
                  </td>
                  <td className="px-4 py-2 text-right text-ink">{z.anzahlBelege}</td>
                  <td className="px-4 py-2 text-right font-mono font-semibold text-ink">{formatPreis(z.umsatzCent)}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink-muted">{z.barCent > 0 ? formatPreis(z.barCent) : '—'}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink-muted">{z.karteCent > 0 ? formatPreis(z.karteCent) : '—'}</td>
                  <td className="px-4 py-2 text-right text-ink-muted text-xs">
                    {gesamtUmsatz > 0 ? `${Math.round((z.umsatzCent / gesamtUmsatz) * 100)} %` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Umsatz-Balkendiagramm (vertikale Balken, rein CSS)
// ---------------------------------------------------------------------------

function UmsatzBalkendiagramm({ data }: { data: BerichtResponse }) {
  if (data.zeilen.length < 2) return null

  const maxCent = Math.max(...data.zeilen.map(z => z.umsatzCent), 1)
  const BAR_H   = 120 // px — max Balkenhöhe

  // Bei mehr als 31 Balken jeden zweiten überspringen
  const zeilen = data.zeilen.length > 31
    ? data.zeilen.filter((_, i) => i % 2 === 0)
    : data.zeilen

  return (
    <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
      <div className="px-4 py-3 bg-panel-2 border-b border-line">
        <h2 className="text-sm font-semibold text-ink">Verlauf</h2>
      </div>
      <div className="px-4 pt-4 pb-2 overflow-x-auto">
        <div
          className="flex items-end gap-1"
          style={{ minWidth: `${zeilen.length * 28}px`, height: `${BAR_H + 36}px` }}
        >
          {zeilen.map(z => {
            const barH = maxCent > 0 ? Math.max(2, Math.round((z.umsatzCent / maxCent) * BAR_H)) : 0
            return (
              <div
                key={z.periode}
                className="relative flex flex-col items-center flex-1 min-w-[20px] group"
                style={{ height: `${BAR_H + 36}px` }}
              >
                {/* Tooltip */}
                <div className="absolute bottom-full mb-1 hidden group-hover:flex flex-col items-center z-10 pointer-events-none">
                  <div className="bg-ink text-surface text-xs rounded px-2 py-1 whitespace-nowrap">
                    <span className="font-medium">{z.periode}</span>
                    <br />
                    <span className="font-mono">{formatPreis(z.umsatzCent)}</span>
                    {z.anzahlBelege > 0 && (
                      <><br /><span className="text-ink-subtle">{z.anzahlBelege} Bel.</span></>
                    )}
                  </div>
                  <div className="w-0 h-0 border-l-4 border-r-4 border-t-4 border-transparent border-t-gray-900" />
                </div>
                {/* Balken-Bereich */}
                <div className="flex-1 flex items-end w-full">
                  <div
                    className={`w-full rounded-t transition-colors ${
                      z.umsatzCent > 0 ? 'bg-brand-400 group-hover:bg-brand-500' : 'bg-panel-2'
                    }`}
                    style={{ height: `${barH}px` }}
                  />
                </div>
                {/* Label */}
                <span className="text-[9px] text-ink-subtle mt-1 w-full text-center truncate leading-tight px-0.5">
                  {z.periode.length > 7 ? z.periode.slice(-5) : z.periode}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Vergleich-Bericht (Aktueller Zeitraum vs. Vorperiode)
// ---------------------------------------------------------------------------

type VergleichPreset = 'woche' | 'monat' | 'jahr'

const VERGLEICH_OPTIONEN: { key: VergleichPreset; label: string; sublabel: string }[] = [
  { key: 'woche', label: 'Diese Woche',   sublabel: 'vs. Vorwoche' },
  { key: 'monat', label: 'Dieser Monat',  sublabel: 'vs. Vormonat' },
  { key: 'jahr',  label: 'Dieses Jahr',   sublabel: 'vs. Vorjahr'  },
]

function berechneVergleichsZeitraeume(preset: VergleichPreset, h: string): {
  vonAkt: string; bisAkt: string
  vonVor: string; bisVor: string
} {
  switch (preset) {
    case 'woche': {
      const vonAkt = startDerWoche(h)
      const bisAkt = addTage(vonAkt, 6)
      return { vonAkt, bisAkt, vonVor: addTage(vonAkt, -7), bisVor: addTage(vonAkt, -1) }
    }
    case 'monat': {
      const vonAkt = startDesMonats(h)
      const bisAkt = endeDesMonats(h)
      // Vormonat: einen Monat zurück
      const vonVor = startDesMonats(addTage(vonAkt, -1))   // Vortag des Monatsersten liegt im Vormonat
      return { vonAkt, bisAkt, vonVor, bisVor: endeDesMonats(vonVor) }
    }
    case 'jahr': {
      const y    = parseInt(h.slice(0, 4))
      const vonAkt = `${y}-01-01`
      const bisAkt = `${y}-12-31`
      return { vonAkt, bisAkt, vonVor: `${y - 1}-01-01`, bisVor: `${y - 1}-12-31` }
    }
  }
}

function VergleichBericht() {
  const auth = getAuth()!
  const [preset, setPreset]     = useState<VergleichPreset>('woche')
  const [kasseIds, setKasseIds] = useState<string[]>([])
  const [geladen, setGeladen]   = useState<{
    vonAkt: string; bisAkt: string
    vonVor: string; bisVor: string
    kasseIds: string[]
  } | null>(null)

  // Zwei parallele Queries — immer mit zwei Einträgen (stabiles Tupel), enabled steuert Ausführung
  const [aktResult, vorResult] = useQueries({
    queries: [
      {
        queryKey: ['bericht-vergleich-akt', geladen] as const,
        queryFn:  () => berichtApi.umsatz({
          kasseIds:          geladen!.kasseIds,
          von:               geladen!.vonAkt,
          bis:               geladen!.bisAkt,
          gruppierung:       'tag' as const,
          nurZielrechnungen: false,
        }),
        enabled: geladen !== null,
      },
      {
        queryKey: ['bericht-vergleich-vor', geladen] as const,
        queryFn:  () => berichtApi.umsatz({
          kasseIds:          geladen!.kasseIds,
          von:               geladen!.vonVor,
          bis:               geladen!.bisVor,
          gruppierung:       'tag' as const,
          nurZielrechnungen: false,
        }),
        enabled: geladen !== null,
      },
    ],
  })

  const isLoading = aktResult.isLoading || vorResult.isLoading
  const isError   = aktResult.isError   || vorResult.isError

  const kassenAnzeige = useMemo(
    () => auth.kassen.map(k => ({ id: k.id, label: k.bezeichnung ?? k.kassenId })),
    [auth.kassen],
  )
  const alleKassenGewaehlt = kasseIds.length === 0

  function toggleKasse(id: string) {
    setKasseIds(prev => prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id])
  }

  function ladeBericht() {
    const zt = berechneVergleichsZeitraeume(preset, heute())
    setGeladen({ ...zt, kasseIds })
  }

  const optionInfo = VERGLEICH_OPTIONEN.find(o => o.key === preset)!

  return (
    <div className="space-y-6">
      {/* Filter */}
      <div className="rounded-lg bg-panel shadow-sm border border-line p-4 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {/* Preset-Auswahl */}
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">
              Vergleich
            </label>
            <div className="space-y-2">
              {VERGLEICH_OPTIONEN.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setPreset(opt.key)}
                  className={`w-full text-left px-3 py-2 rounded border transition ${
                    preset === opt.key
                      ? 'bg-brand-50 border-brand-300 text-brand-700'
                      : 'bg-panel border-line text-ink hover:bg-panel-2'
                  }`}
                >
                  <div className="text-sm font-medium">{opt.label}</div>
                  <div className="text-xs text-ink-subtle">{opt.sublabel}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Zeitraum-Vorschau */}
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">
              Zeiträume
            </label>
            {(() => {
              const zt = berechneVergleichsZeitraeume(preset, heute())
              return (
                <div className="space-y-3">
                  <div className="rounded border border-brand-200 bg-brand-50 p-3">
                    <p className="text-xs font-semibold text-brand-700 mb-0.5">Aktueller Zeitraum</p>
                    <p className="text-sm font-mono text-brand-900">
                      {formatDatumAnzeige(zt.vonAkt)} – {formatDatumAnzeige(zt.bisAkt)}
                    </p>
                  </div>
                  <div className="rounded border border-line bg-panel-2 p-3">
                    <p className="text-xs font-semibold text-ink-muted mb-0.5">Vorperiode</p>
                    <p className="text-sm font-mono text-ink">
                      {formatDatumAnzeige(zt.vonVor)} – {formatDatumAnzeige(zt.bisVor)}
                    </p>
                  </div>
                </div>
              )
            })()}
          </div>

          {/* Kassen */}
          {kassenAnzeige.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Kasse</label>
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={alleKassenGewaehlt} onChange={() => setKasseIds([])} className="rounded" />
                  <span className={alleKassenGewaehlt ? 'font-medium text-ink' : 'text-ink-muted'}>Alle Kassen</span>
                </label>
                {kassenAnzeige.map(k => (
                  <label key={k.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={kasseIds.includes(k.id)} onChange={() => toggleKasse(k.id)} className="rounded" />
                    <span className={kasseIds.includes(k.id) ? 'font-medium text-ink' : 'text-ink-muted'}>{k.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-line flex justify-end">
          <Button onClick={ladeBericht} loading={isLoading}>
            {optionInfo.label} vs. {optionInfo.sublabel.replace('vs. ', '')} laden
          </Button>
        </div>
      </div>

      {isError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Fehler beim Laden eines Berichts
        </div>
      )}

      {aktResult.data && vorResult.data && (
        <VergleichErgebnis
          akt={aktResult.data}
          vor={vorResult.data}
          aktLabel={optionInfo.label}
          vorLabel={optionInfo.sublabel.replace('vs. ', '')}
        />
      )}
    </div>
  )
}

function VergleichErgebnis({
  akt, vor, aktLabel, vorLabel,
}: {
  akt:      BerichtResponse
  vor:      BerichtResponse
  aktLabel: string
  vorLabel: string
}) {
  const a = akt.gesamt
  const v = vor.gesamt

  const delta        = a.umsatzCent - v.umsatzCent
  const deltaPct     = v.umsatzCent !== 0 ? Math.round((delta / Math.abs(v.umsatzCent)) * 100) : null
  const deltaPositiv = delta >= 0

  const deltaBarCent   = a.barCent   - v.barCent
  const deltaKarteCent = a.karteCent - v.karteCent
  const deltaBelege    = a.anzahlBelege - v.anzahlBelege

  /** Kleines farbiges Chip mit Pfeil für Delta-Werte */
  function absDeltaChip(wert: number, fmtFn: (n: number) => string) {
    const pos = wert >= 0
    return (
      <span className={`inline-flex items-center gap-0.5 text-xs font-semibold px-1.5 py-0.5 rounded ${
        pos ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
      }`}>
        {pos ? '▲' : '▼'} {fmtFn(Math.abs(wert))}
      </span>
    )
  }

  const zahlarten = [
    { label: 'Barzahlung',    aktCent: a.barCent,   vorCent: v.barCent,   deltaCent: deltaBarCent   },
    { label: 'Kartenzahlung', aktCent: a.karteCent, vorCent: v.karteCent, deltaCent: deltaKarteCent },
  ].filter(z => z.aktCent !== 0 || z.vorCent !== 0)

  return (
    <div className="space-y-4">
      {/* KPI-Kacheln */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-lg border border-brand-200 bg-brand-50 shadow-sm p-4">
          <p className="text-xs text-brand-600 font-medium">{aktLabel}</p>
          <p className="font-mono font-bold text-xl mt-1 text-brand-800">{formatPreis(a.umsatzCent)}</p>
          <p className="text-xs text-brand-500 mt-0.5">{a.anzahlBelege} Belege</p>
        </div>
        <div className="rounded-lg border border-line bg-panel shadow-sm p-4">
          <p className="text-xs text-ink-muted font-medium">{vorLabel}</p>
          <p className="font-mono font-semibold text-xl mt-1 text-ink">{formatPreis(v.umsatzCent)}</p>
          <p className="text-xs text-ink-subtle mt-0.5">{v.anzahlBelege} Belege</p>
        </div>
        <div className={`rounded-lg border shadow-sm p-4 ${deltaPositiv ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'}`}>
          <p className={`text-xs font-medium ${deltaPositiv ? 'text-green-600' : 'text-red-600'}`}>Differenz</p>
          <p className={`font-mono font-bold text-xl mt-1 ${deltaPositiv ? 'text-green-800' : 'text-red-800'}`}>
            {delta >= 0 ? '+' : ''}{formatPreis(delta)}
          </p>
          <p className={`text-xs mt-0.5 ${deltaPositiv ? 'text-green-500' : 'text-red-500'}`}>
            {deltaBelege >= 0 ? '+' : ''}{deltaBelege} Belege
          </p>
        </div>
        <div className={`rounded-lg border shadow-sm p-4 ${deltaPositiv ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'}`}>
          <p className={`text-xs font-medium ${deltaPositiv ? 'text-green-600' : 'text-red-600'}`}>Veränderung</p>
          <p className={`font-mono font-bold text-2xl mt-1 ${deltaPositiv ? 'text-green-800' : 'text-red-800'}`}>
            {deltaPct !== null
              ? `${deltaPct >= 0 ? '+' : ''}${deltaPct} %`
              : v.umsatzCent === 0 ? '—' : '>999 %'}
          </p>
          <p className={`text-xs mt-0.5 ${deltaPositiv ? 'text-green-500' : 'text-red-500'}`}>
            {deltaPositiv ? 'Zuwachs' : 'Rückgang'}
          </p>
        </div>
      </div>

      {/* Zahlungsarten-Vergleich */}
      {zahlarten.length > 0 && (
        <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
          <div className="px-4 py-3 bg-panel-2 border-b border-line">
            <h2 className="text-sm font-semibold text-ink">Zahlungsarten</h2>
          </div>
          <div className="p-4 space-y-4">
            {zahlarten.map(z => {
              const maxV = Math.max(z.aktCent, z.vorCent, 1)
              return (
                <div key={z.label}>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-sm text-ink">{z.label}</span>
                    {absDeltaChip(z.deltaCent, formatPreis)}
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-brand-600 w-20 shrink-0 font-medium">{aktLabel}</span>
                      <div className="flex-1 h-5 bg-brand-100 rounded-full overflow-hidden">
                        <div className="h-full rounded-full bg-brand-400"
                          style={{ width: `${Math.round((z.aktCent / maxV) * 100)}%` }} />
                      </div>
                      <span className="text-xs font-mono text-ink w-24 text-right shrink-0">{formatPreis(z.aktCent)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-ink-subtle w-20 shrink-0">{vorLabel}</span>
                      <div className="flex-1 h-5 bg-panel-2 rounded-full overflow-hidden">
                        <div className="h-full rounded-full bg-line-strong"
                          style={{ width: `${Math.round((z.vorCent / maxV) * 100)}%` }} />
                      </div>
                      <span className="text-xs font-mono text-ink-subtle w-24 text-right shrink-0">{formatPreis(z.vorCent)}</span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Vergleichs-Tabelle */}
      <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
        <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Kennzahlen im Vergleich</h2>
          <ExportButtons
            dateiBasis={`bericht-vergleich_${akt.von}_vs_${vor.von}`}
            titel="Zeitraum-Vergleich"
            kassen={kassenText(akt.kasseIds)}
            zeitraum={`${aktLabel} vs. ${vorLabel}`}
            zeilen={() => {
            const kopfzeile = ['Kennzahl', aktLabel, vorLabel, 'Differenz', 'Veränderung (%)']
            const rows: string[][] = [
              ['Umsatz (€)',   centZuEuro(a.umsatzCent), centZuEuro(v.umsatzCent), centZuEuro(delta),         deltaPct !== null ? `${deltaPct}` : ''],
              ['Bar (€)',      centZuEuro(a.barCent),    centZuEuro(v.barCent),    centZuEuro(deltaBarCent),   ''],
              ['Karte (€)',    centZuEuro(a.karteCent),  centZuEuro(v.karteCent),  centZuEuro(deltaKarteCent), ''],
              ['Belege',       String(a.anzahlBelege),   String(v.anzahlBelege),   String(deltaBelege),        ''],
            ]
              return [kopfzeile, ...rows]
            }}
          />
        </div>
        <table className="w-full text-sm">
          <thead className="bg-panel-2 text-xs uppercase tracking-wide text-ink-muted border-b border-line">
            <tr>
              <th className="px-4 py-2 font-semibold text-left">Kennzahl</th>
              <th className="px-4 py-2 font-semibold text-right text-brand-700">{aktLabel}</th>
              <th className="px-4 py-2 font-semibold text-right text-ink-muted">{vorLabel}</th>
              <th className="px-4 py-2 font-semibold text-right">Differenz</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            <VergleichZeile label="Netto-Umsatz"  aktStr={formatPreis(a.umsatzCent)} vorStr={formatPreis(v.umsatzCent)} deltaStr={`${delta >= 0 ? '+' : ''}${formatPreis(delta)}`}  pos={delta >= 0} />
            <VergleichZeile label="Barzahlung"    aktStr={formatPreis(a.barCent)}    vorStr={formatPreis(v.barCent)}    deltaStr={`${deltaBarCent >= 0 ? '+' : ''}${formatPreis(deltaBarCent)}`}    pos={deltaBarCent >= 0} />
            <VergleichZeile label="Kartenzahlung" aktStr={formatPreis(a.karteCent)}  vorStr={formatPreis(v.karteCent)}  deltaStr={`${deltaKarteCent >= 0 ? '+' : ''}${formatPreis(deltaKarteCent)}`}  pos={deltaKarteCent >= 0} />
            <VergleichZeile label="Belege"        aktStr={String(a.anzahlBelege)}    vorStr={String(v.anzahlBelege)}    deltaStr={`${deltaBelege >= 0 ? '+' : ''}${deltaBelege}`}                     pos={deltaBelege >= 0} />
          </tbody>
        </table>
        <div className="px-4 py-2 bg-panel-2 border-t border-line text-xs text-ink-subtle">
          {aktLabel}: {formatDatumAnzeige(akt.von)} – {formatDatumAnzeige(akt.bis)}
          {' · '}
          {vorLabel}: {formatDatumAnzeige(vor.von)} – {formatDatumAnzeige(vor.bis)}
        </div>
      </div>
    </div>
  )
}

function VergleichZeile({ label, aktStr, vorStr, deltaStr, pos }: {
  label:    string
  aktStr:   string
  vorStr:   string
  deltaStr: string
  pos:      boolean
}) {
  return (
    <tr className="hover:bg-panel-2">
      <td className="px-4 py-2 text-ink">{label}</td>
      <td className="px-4 py-2 text-right font-mono font-semibold text-brand-800">{aktStr}</td>
      <td className="px-4 py-2 text-right font-mono text-ink-muted">{vorStr}</td>
      <td className={`px-4 py-2 text-right font-mono text-xs ${pos ? 'text-green-700' : 'text-red-700'}`}>
        {deltaStr}
      </td>
    </tr>
  )
}

function WarengruppeTabelle({ data }: { data: WarengruppeBerichtResponse }) {
  if (data.zeilen.length === 0) {
    return <div className="rounded-lg bg-panel border border-line p-8 text-center text-sm text-ink-muted">Keine Belege im gewählten Zeitraum.</div>
  }

  const gesamtUmsatz = data.zeilen.reduce((s, z) => s + z.umsatzCent, 0)

  return (
    <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
      <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink">
          {data.zeilen.length} Warengruppen ({formatDatumAnzeige(data.von)} – {formatDatumAnzeige(data.bis)})
        </h2>
        <ExportButtons
          dateiBasis={`bericht-warengruppe_${data.von}_${data.bis}`}
            titel="Warengruppen"
            kassen={kassenText(data.kasseIds)}
            zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
          zeilen={() => {
          const kopfzeile = ['Warengruppe', 'Menge', 'Umsatz (€)', 'Anteil (%)']
          const datenzeilen = data.zeilen.map(z => [
            z.kategorieName,
            String(z.mengeSumme),
            centZuEuro(z.umsatzCent),
            gesamtUmsatz !== 0 ? String(Math.round(Math.abs(z.umsatzCent / gesamtUmsatz) * 100)) : '0',
          ])
          const fusszeile = [
            'Gesamt',
            String(data.zeilen.reduce((s, z) => s + z.mengeSumme, 0)),
            centZuEuro(gesamtUmsatz),
            '100',
          ]
            return [kopfzeile, ...datenzeilen, fusszeile]
          }}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted border-b border-line">
            <tr>
              <th className="px-4 py-2 font-semibold">Warengruppe</th>
              <th className="px-4 py-2 font-semibold text-right">Menge</th>
              <th className="px-4 py-2 font-semibold text-right">Umsatz</th>
              <th className="px-4 py-2 font-semibold text-right">Anteil</th>
              <th className="px-4 py-2 font-semibold">Verteilung</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.zeilen.map(z => {
              const anteil = gesamtUmsatz !== 0 ? Math.round(Math.abs(z.umsatzCent / gesamtUmsatz) * 100) : 0
              return (
                <tr key={z.kategorieName} className="hover:bg-panel-2">
                  <td className="px-4 py-2 text-ink font-medium">{z.kategorieName}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink">{z.mengeSumme}</td>
                  <td className="px-4 py-2 text-right font-mono font-semibold text-ink">{formatPreis(z.umsatzCent)}</td>
                  <td className="px-4 py-2 text-right text-ink-muted text-xs">{anteil} %</td>
                  <td className="px-4 py-2 w-32">
                    <div className="h-2 rounded-full bg-panel-2 overflow-hidden">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${anteil}%` }} />
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line-strong bg-panel-2 font-semibold">
              <td className="px-4 py-2 text-ink">Gesamt</td>
              <td className="px-4 py-2 text-right font-mono">{data.zeilen.reduce((s, z) => s + z.mengeSumme, 0)}</td>
              <td className="px-4 py-2 text-right font-mono text-ink">{formatPreis(gesamtUmsatz)}</td>
              <td className="px-4 py-2 text-right text-ink-subtle text-xs">100 %</td>
              <td className="px-4 py-2" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Kellner-Bericht
// ---------------------------------------------------------------------------

function KellnerBericht() {
  const auth = getAuth()!

  const [preset,   setPreset]   = useState<ZeitraumPreset>('monat')
  const [von,      setVon]      = useState(() => berechneZeitraum('monat', heute()).von)
  const [bis,      setBis]      = useState(() => berechneZeitraum('monat', heute()).bis)
  const [kasseIds, setKasseIds] = useState<string[]>([])
  const [geladenerFilter, setGeladenerFilter] = useState<{
    kasseIds: string[]; von: string; bis: string
  } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-kellner', geladenerFilter],
    queryFn:  () => berichtApi.kellner(geladenerFilter!),
    enabled:  geladenerFilter !== null,
  })

  const ladeBericht = useCallback(() => setGeladenerFilter({ kasseIds, von, bis }), [kasseIds, von, bis])

  function waehlePreset(p: ZeitraumPreset) {
    setPreset(p)
    if (p !== 'individuell') {
      const { von: v, bis: b } = berechneZeitraum(p, heute())
      setVon(v); setBis(b)
    }
  }

  const kassenAnzeige = useMemo(() => auth.kassen.map(k => ({
    id: k.id, label: k.bezeichnung ?? k.kassenId,
  })), [auth.kassen])

  return (
    <div className="space-y-6">
      <div className="rounded-lg bg-panel shadow-sm border border-line p-4 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Zeitraum</label>
            <div className="space-y-1">
              {ZEITRAUM_OPTIONEN.map(opt => (
                <button key={opt.key} type="button" onClick={() => waehlePreset(opt.key)}
                  className={`w-full text-left px-3 py-1.5 rounded text-sm transition ${preset === opt.key ? 'bg-brand-50 text-brand-700 font-medium' : 'text-ink hover:bg-panel-2'}`}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Datum</label>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Von</span>
                <input type="date" value={von} max={bis} onChange={e => { setVon(e.target.value); setPreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 outline-none" />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Bis</span>
                <input type="date" value={bis} min={von} max={heute()} onChange={e => { setBis(e.target.value); setPreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 outline-none" />
              </div>
            </div>
          </div>
          {kassenAnzeige.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Kasse</label>
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={kasseIds.length === 0} onChange={() => setKasseIds([])} className="rounded" />
                  <span className={kasseIds.length === 0 ? 'font-medium text-ink' : 'text-ink-muted'}>Alle Kassen</span>
                </label>
                {kassenAnzeige.map(k => (
                  <label key={k.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={kasseIds.includes(k.id)}
                      onChange={() => setKasseIds(prev => prev.includes(k.id) ? prev.filter(x => x !== k.id) : [...prev, k.id])}
                      className="rounded" />
                    <span className={kasseIds.includes(k.id) ? 'font-medium text-ink' : 'text-ink-muted'}>{k.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="pt-2 border-t border-line flex justify-end">
          <Button onClick={ladeBericht} loading={isLoading}>Bericht laden</Button>
        </div>
      </div>

      {isError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error instanceof Error ? error.message : 'Fehler beim Laden'}
        </div>
      )}
      {data && <KellnerBerichtTabelle data={data} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Kassen-Vergleich
// ---------------------------------------------------------------------------

function KassenVergleichBericht() {
  const { preset, von, bis, waehlePreset, setVon, setBis } = useFilterState()
  const [geladenerFilter, setGeladenerFilter] = useState<{ von: string; bis: string } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-kassen-vergleich', geladenerFilter],
    queryFn:  () => berichtApi.kassenVergleich(geladenerFilter!),
    enabled:  geladenerFilter !== null,
  })

  return (
    <div className="space-y-6">
      <div className="rounded-lg bg-panel shadow-sm border border-line p-4 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Zeitraum</label>
            <div className="space-y-1">
              {ZEITRAUM_OPTIONEN.map(opt => (
                <button key={opt.key} type="button" onClick={() => waehlePreset(opt.key)}
                  className={`w-full text-left px-3 py-1.5 rounded text-sm transition ${
                    preset === opt.key ? 'bg-brand-50 text-brand-700 font-medium' : 'text-ink hover:bg-panel-2'
                  }`}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Datum</label>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Von</span>
                <input type="date" value={von} max={bis}
                  onChange={e => { setVon(e.target.value); waehlePreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none" />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Bis</span>
                <input type="date" value={bis} min={von} max={heute()}
                  onChange={e => { setBis(e.target.value); waehlePreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none" />
              </div>
            </div>
          </div>
        </div>
        <div className="pt-2 border-t border-line flex justify-end">
          <Button onClick={() => setGeladenerFilter({ von, bis })} loading={isLoading}>Bericht laden</Button>
        </div>
      </div>

      {isError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error instanceof Error ? error.message : 'Fehler beim Laden'}
        </div>
      )}
      {data && <KassenVergleichTabelle data={data} />}
    </div>
  )
}

function KassenVergleichTabelle({ data }: { data: KassenVergleichResponse }) {
  const g = data.gesamt

  if (data.zeilen.length === 0) {
    return <div className="rounded-lg bg-panel border border-line p-8 text-center text-sm text-ink-muted">Keine Kassen gefunden.</div>
  }

  const maxUmsatz = Math.max(...data.zeilen.map(z => Math.abs(z.umsatzCent)), 1)

  return (
    <div className="space-y-4">
      {/* Gesamt-KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Kachel label="Gesamtumsatz"    wert={formatPreis(g.umsatzCent)}   sub={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`} hervor />
        <Kachel label="Belege gesamt"   wert={String(g.anzahlBelege)}      sub={g.anzahlStornos > 0 ? `${g.anzahlStornos} Stornos` : 'keine Stornos'} />
        <Kachel label="Bar gesamt"      wert={formatPreis(g.barCent)}       sub={pct(g.barCent, g.umsatzCent)} />
        <Kachel label="Karte gesamt"    wert={formatPreis(g.karteCent)}     sub={pct(g.karteCent, g.umsatzCent)} />
      </div>

      {/* Kassen-Karten */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {data.zeilen.map((z: KassenVergleichZeile) => {
          const anteil = g.umsatzCent !== 0 ? Math.round(Math.abs(z.umsatzCent / g.umsatzCent) * 100) : 0
          const balkenBreite = Math.round(Math.abs(z.umsatzCent / maxUmsatz) * 100)
          return (
            <div key={z.kasseId} className="rounded-lg border border-line bg-panel shadow-sm p-4 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-semibold text-ink">{z.bezeichnung ?? z.kassenId}</p>
                  <p className="text-xs text-ink-subtle font-mono">{z.kassenId}</p>
                </div>
                <span className="text-xs font-medium text-ink-muted bg-panel-2 px-2 py-0.5 rounded-full">{anteil} %</span>
              </div>
              <div>
                <div className="flex justify-between items-baseline mb-1">
                  <span className="text-2xl font-mono font-bold text-ink">{formatPreis(z.umsatzCent)}</span>
                </div>
                <div className="h-2 rounded-full bg-panel-2 overflow-hidden">
                  <div className="h-full rounded-full bg-brand-500" style={{ width: `${balkenBreite}%` }} />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs text-center border-t border-line pt-2">
                <div>
                  <p className="text-ink-subtle">Belege</p>
                  <p className="font-semibold text-ink">{z.anzahlBelege}</p>
                </div>
                <div>
                  <p className="text-ink-subtle">Ø Bon</p>
                  <p className="font-semibold text-ink font-mono">{formatPreis(z.avgBonCent)}</p>
                </div>
                <div>
                  <p className="text-ink-subtle">Karte</p>
                  <p className="font-semibold text-ink">{pct(z.karteCent, z.umsatzCent) || '—'}</p>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Detail-Tabelle + CSV */}
      <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
        <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">
            {data.zeilen.length} Kassen ({formatDatumAnzeige(data.von)} – {formatDatumAnzeige(data.bis)})
          </h2>
          <ExportButtons
            dateiBasis={`bericht-kassen_${data.von}_${data.bis}`}
            titel="Kassen-Vergleich"
            zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
            zeilen={() => {
            const kopfzeile = ['Kasse', 'Kassen-ID', 'Belege', 'Stornos', 'Umsatz (€)', 'Bar (€)', 'Karte (€)', 'Sonstige (€)', 'Ø Bon (€)', 'Anteil (%)']
            const datenzeilen = data.zeilen.map(z => [
              z.bezeichnung ?? z.kassenId,
              z.kassenId,
              String(z.anzahlBelege),
              String(z.anzahlStornos),
              centZuEuro(z.umsatzCent),
              centZuEuro(z.barCent),
              centZuEuro(z.karteCent),
              centZuEuro(z.sonstigCent),
              centZuEuro(z.avgBonCent),
              g.umsatzCent !== 0 ? String(Math.round(Math.abs(z.umsatzCent / g.umsatzCent) * 100)) : '0',
            ])
            const fusszeile = ['Gesamt', '', String(g.anzahlBelege), String(g.anzahlStornos), centZuEuro(g.umsatzCent), centZuEuro(g.barCent), centZuEuro(g.karteCent), centZuEuro(g.sonstigCent), '', '100']
              return [kopfzeile, ...datenzeilen, fusszeile]
            }}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted border-b border-line">
              <tr>
                <th className="px-4 py-2 font-semibold">Kasse</th>
                <th className="px-4 py-2 font-semibold text-right">Belege</th>
                <th className="px-4 py-2 font-semibold text-right">Stornos</th>
                <th className="px-4 py-2 font-semibold text-right">Umsatz</th>
                <th className="px-4 py-2 font-semibold text-right">Bar</th>
                <th className="px-4 py-2 font-semibold text-right">Karte</th>
                <th className="px-4 py-2 font-semibold text-right">Ø Bon</th>
                <th className="px-4 py-2 font-semibold text-right">Anteil</th>
                <th className="px-4 py-2 w-24" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.zeilen.map((z: KassenVergleichZeile) => {
                const anteil = g.umsatzCent !== 0 ? Math.round(Math.abs(z.umsatzCent / g.umsatzCent) * 100) : 0
                return (
                  <tr key={z.kasseId} className="hover:bg-panel-2">
                    <td className="px-4 py-2">
                      <p className="font-medium text-ink">{z.bezeichnung ?? z.kassenId}</p>
                      <p className="text-xs text-ink-subtle font-mono">{z.kassenId}</p>
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-ink">{z.anzahlBelege}</td>
                    <td className={`px-4 py-2 text-right font-mono ${z.anzahlStornos > 0 ? 'text-red-600' : 'text-ink-subtle'}`}>
                      {z.anzahlStornos > 0 ? z.anzahlStornos : '—'}
                    </td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-ink">{formatPreis(z.umsatzCent)}</td>
                    <td className="px-4 py-2 text-right font-mono text-ink">{z.barCent > 0 ? formatPreis(z.barCent) : '—'}</td>
                    <td className="px-4 py-2 text-right font-mono text-ink">{z.karteCent > 0 ? formatPreis(z.karteCent) : '—'}</td>
                    <td className="px-4 py-2 text-right font-mono text-ink-muted">{z.anzahlBelege > 0 ? formatPreis(z.avgBonCent) : '—'}</td>
                    <td className="px-4 py-2 text-right text-ink-muted text-xs">{anteil} %</td>
                    <td className="px-4 py-2">
                      <div className="h-2 rounded-full bg-panel-2 overflow-hidden">
                        <div className="h-full rounded-full bg-brand-500" style={{ width: `${anteil}%` }} />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-line-strong bg-panel-2 font-semibold">
                <td className="px-4 py-2 text-ink">Gesamt</td>
                <td className="px-4 py-2 text-right font-mono">{g.anzahlBelege}</td>
                <td className={`px-4 py-2 text-right font-mono ${g.anzahlStornos > 0 ? 'text-red-600' : 'text-ink-subtle'}`}>
                  {g.anzahlStornos > 0 ? g.anzahlStornos : '—'}
                </td>
                <td className="px-4 py-2 text-right font-mono text-ink">{formatPreis(g.umsatzCent)}</td>
                <td className="px-4 py-2 text-right font-mono">{g.barCent > 0 ? formatPreis(g.barCent) : '—'}</td>
                <td className="px-4 py-2 text-right font-mono">{g.karteCent > 0 ? formatPreis(g.karteCent) : '—'}</td>
                <td className="px-4 py-2 text-right font-mono text-ink-muted">
                  {g.anzahlBelege > 0 ? formatPreis(Math.round(g.umsatzCent / g.anzahlBelege)) : '—'}
                </td>
                <td className="px-4 py-2 text-right text-ink-subtle text-xs">100 %</td>
                <td className="px-4 py-2" />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Küchen-Bericht: KDS-Durchlaufzeiten je Station/Artikel + Stoßzeiten
// ---------------------------------------------------------------------------

function KuechenBericht() {
  const [preset, setPreset] = useState<ZeitraumPreset>('woche')
  const [von,    setVon]    = useState(() => berechneZeitraum('woche', heute()).von)
  const [bis,    setBis]    = useState(() => berechneZeitraum('woche', heute()).bis)
  const [geladenerFilter, setGeladenerFilter] = useState<{ von: string; bis: string } | null>(null)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-kueche', geladenerFilter],
    queryFn:  () => berichtApi.kueche(geladenerFilter!),
    enabled:  geladenerFilter !== null,
  })

  function waehlePreset(p: ZeitraumPreset) {
    setPreset(p)
    if (p !== 'individuell') {
      const { von: v, bis: b } = berechneZeitraum(p, heute())
      setVon(v); setBis(b)
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg bg-panel shadow-sm border border-line p-4 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Zeitraum</label>
            <div className="space-y-1">
              {ZEITRAUM_OPTIONEN.map(opt => (
                <button key={opt.key} type="button" onClick={() => waehlePreset(opt.key)}
                  className={`w-full text-left px-3 py-1.5 rounded text-sm transition ${preset === opt.key ? 'bg-brand-50 text-brand-700 font-medium' : 'text-ink hover:bg-panel-2'}`}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Datum</label>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Von</span>
                <input type="date" value={von} max={bis} onChange={e => { setVon(e.target.value); setPreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 outline-none" />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted w-6">Bis</span>
                <input type="date" value={bis} min={von} max={heute()} onChange={e => { setBis(e.target.value); setPreset('individuell') }}
                  className="flex-1 rounded border border-line-strong px-2 py-1.5 text-sm focus:border-brand-500 outline-none" />
              </div>
            </div>
          </div>
        </div>
        <div className="pt-2 border-t border-line flex justify-end">
          <Button onClick={() => setGeladenerFilter({ von, bis })} loading={isLoading}>Bericht laden</Button>
        </div>
      </div>

      {isError && (
        <div className="rounded-md p-3 text-sm bg-red-50 border border-red-200 text-red-700">
          {error instanceof Error ? error.message : 'Bericht konnte nicht geladen werden'}
        </div>
      )}

      {data && <KuechenBerichtAnzeige data={data} />}
    </div>
  )
}

/** Stationsfarben — identisch zur KDS-App, damit Bericht und Bildschirm zusammenpassen. */
const KDS_STATION_FARBEN: Record<string, string> = {
  kueche: '#ef4444', schank: '#3b82f6', kalte_kueche: '#06b6d4', dessert: '#a855f7',
}

/**
 * Ø-Zubereitungszeit im Zeitverlauf, eine Linie je Station (SVG, ohne Chart-Lib).
 * Buckets kommen sortiert vom Backend ('YYYY-MM-DD( HH:00)').
 */
function KuechenVerlaufChart({ data }: { data: KuechenBerichtResponse }) {
  const buckets = [...new Set(data.verlauf.map(v => v.zeitpunkt))].sort()
  if (buckets.length < 2) return null   // eine Stützstelle ergibt keine Linie

  const stationen = [...new Set(data.verlauf.map(v => v.station))]
  const maxMin    = Math.max(...data.verlauf.map(v => v.avgMinuten), 1)
  const yMax      = Math.ceil(maxMin * 1.15)

  const B = { l: 44, r: 12, t: 10, b: 26 }          // Ränder für Achsen-Beschriftung
  const W = 720, H = 240
  const x = (i: number)   => B.l + (i / (buckets.length - 1)) * (W - B.l - B.r)
  const y = (min: number) => H - B.b - (min / yMax) * (H - B.t - B.b)

  const label = (zp: string) =>
    data.granularitaet === 'stunde'
      ? zp.slice(11, 16)                                       // 'HH:00'
      : `${zp.slice(8, 10)}.${zp.slice(5, 7)}.`                // 'TT.MM.'
  // Höchstens ~8 X-Beschriftungen, sonst überlappen sie
  const schritt = Math.max(1, Math.ceil(buckets.length / 8))

  const proStation = new Map(stationen.map(s => [s, new Map(
    data.verlauf.filter(v => v.station === s).map(v => [v.zeitpunkt, v] as const),
  )]))

  const stationName = (s: string) => (STATION_LABELS as Record<string, string>)[s as Station] ?? s

  return (
    <div className="rounded-lg border border-line bg-panel p-4">
      <h3 className="text-sm font-semibold text-ink mb-1">Ø Zubereitungszeit im Verlauf</h3>
      <p className="text-xs text-ink-subtle mb-3">
        {data.granularitaet === 'stunde' ? 'stundenweise' : 'tageweise'} · Minuten je Station
      </p>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[560px]" role="img">
          {/* Y-Raster + Beschriftung */}
          {[0, 0.25, 0.5, 0.75, 1].map(f => {
            const wert = Math.round(yMax * f * 10) / 10
            return (
              <g key={f}>
                <line x1={B.l} x2={W - B.r} y1={y(wert)} y2={y(wert)} stroke="currentColor" className="text-line" strokeWidth={1} />
                <text x={B.l - 6} y={y(wert) + 4} textAnchor="end" fontSize={11} fill="currentColor" className="text-ink-muted">
                  {wert.toLocaleString('de-AT')}
                </text>
              </g>
            )
          })}
          {/* X-Beschriftung */}
          {buckets.map((b, i) => (i % schritt === 0 || i === buckets.length - 1) && (
            <text key={b} x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="currentColor" className="text-ink-muted">
              {label(b)}
            </text>
          ))}
          {/* Eine Linie je Station */}
          {stationen.map(s => {
            const werte = proStation.get(s)!
            const punkte = buckets
              .map((b, i) => ({ i, v: werte.get(b) }))
              .filter((p): p is { i: number; v: (typeof data.verlauf)[number] } => !!p.v)
            if (punkte.length === 0) return null
            const farbe = KDS_STATION_FARBEN[s] ?? '#6b7280'
            return (
              <g key={s}>
                <polyline
                  points={punkte.map(p => `${x(p.i)},${y(p.v.avgMinuten)}`).join(' ')}
                  fill="none" stroke={farbe} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round"
                />
                {punkte.map(p => (
                  <circle key={p.v.zeitpunkt} cx={x(p.i)} cy={y(p.v.avgMinuten)} r={3.5} fill={farbe}>
                    <title>{`${stationName(s)} · ${label(p.v.zeitpunkt)} · Ø ${p.v.avgMinuten.toFixed(1).replace('.', ',')} min (${p.v.anzahlBons} Bons)`}</title>
                  </circle>
                ))}
              </g>
            )
          })}
        </svg>
      </div>
      {/* Legende */}
      <div className="mt-2 flex flex-wrap gap-3">
        {stationen.map(s => (
          <span key={s} className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: KDS_STATION_FARBEN[s] ?? '#6b7280' }} />
            {stationName(s)}
          </span>
        ))}
      </div>
    </div>
  )
}

function KuechenBerichtAnzeige({ data }: { data: KuechenBerichtResponse }) {
  if (data.gesamtBons === 0 && data.offeneBons === 0) {
    return <p className="text-sm text-ink-muted">Keine KDS-Bons in diesem Zeitraum. (Die Durchlaufzeit wird seit v0.7.117 beim Erledigen erfasst — ältere Bons erscheinen hier nicht.)</p>
  }

  const maxStunde  = Math.max(...data.stunden.map(s => s.anzahlBons), 1)
  const fmtMin     = (m: number) => `${m.toFixed(1).replace('.', ',')} min`
  const stationName = (s: string) => (STATION_LABELS as Record<string, string>)[s as Station] ?? s

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {([
          { label: 'Erledigte Bons',   wert: String(data.gesamtBons) },
          { label: 'Ø Zubereitung',    wert: data.gesamtBons > 0 ? fmtMin(data.avgMinutenGesamt) : '—' },
          { label: 'Stationen',        wert: String(data.stationen.length) },
          { label: 'Noch offene Bons', wert: String(data.offeneBons) },
        ] as const).map(k => (
          <div key={k.label} className="rounded-lg border border-line bg-panel p-4">
            <p className="text-xs text-ink-muted">{k.label}</p>
            <p className="mt-1 text-xl font-bold text-ink">{k.wert}</p>
          </div>
        ))}
      </div>

      <div className="flex justify-end gap-3">
        <DruckenButtons
          dateiBasis={`bericht-kueche_${data.von}_${data.bis}`}
          titel="Küchen-Bericht"
          kassen={kassenText(undefined)}
          zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
          zeilen={() => [
            ['Station', 'Bons', 'Ø Dauer', 'Median', 'Längste'],
            ...data.stationen.map(z => [
              stationName(z.station), String(z.anzahlBons),
              fmtMin(z.avgMinuten), fmtMin(z.medianMinuten), fmtMin(z.maxMinuten),
            ]),
          ]}
        />
      </div>

      <KuechenVerlaufChart data={data} />

      {data.stationen.length > 0 && (
        <div className="rounded-lg border border-line bg-panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-panel-2">
                <th className="px-4 py-3 text-left font-semibold text-ink">Station</th>
                <th className="px-4 py-3 text-right font-semibold text-ink">Bons</th>
                <th className="px-4 py-3 text-right font-semibold text-ink">Ø Dauer</th>
                <th className="px-4 py-3 text-right font-semibold text-ink">Median</th>
                <th className="px-4 py-3 text-right font-semibold text-ink">Längste</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.stationen.map(z => (
                <tr key={z.station} className="hover:bg-panel-2">
                  <td className="px-4 py-3 font-medium text-ink">{stationName(z.station)}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink">{z.anzahlBons}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-ink">{fmtMin(z.avgMinuten)}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink">{fmtMin(z.medianMinuten)}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink-muted">{fmtMin(z.maxMinuten)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.topArtikel.length > 0 && (
        <div className="rounded-lg border border-line bg-panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-panel-2">
                <th className="px-4 py-3 text-left font-semibold text-ink">Artikel (Top 15)</th>
                <th className="px-4 py-3 text-right font-semibold text-ink">Anzahl</th>
                <th className="px-4 py-3 text-right font-semibold text-ink">Ø Bon-Dauer</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.topArtikel.map(z => (
                <tr key={z.bezeichnung} className="hover:bg-panel-2">
                  <td className="px-4 py-3 font-medium text-ink">{z.bezeichnung}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink">{z.anzahl}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink">{fmtMin(z.avgMinuten)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-4 py-2 text-xs text-ink-subtle border-t border-line">
            Ø Bon-Dauer = Durchschnitt der Bons, auf denen der Artikel stand (Bons werden als Ganzes erledigt).
          </p>
        </div>
      )}

      {data.stunden.length > 0 && (
        <div className="rounded-lg border border-line bg-panel p-4">
          <h3 className="text-sm font-semibold text-ink mb-3">Bons nach Tageszeit</h3>
          <div className="space-y-1">
            {data.stunden.map(s => (
              <div key={s.stunde} className="flex items-center gap-2">
                <span className="text-xs font-mono text-ink-muted w-12">{String(s.stunde).padStart(2, '0')}:00</span>
                <div className="flex-1 h-3 rounded-full bg-panel-2 overflow-hidden">
                  <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.round(s.anzahlBons / maxStunde * 100)}%` }} />
                </div>
                <span className="text-xs font-mono text-ink w-8 text-right">{s.anzahlBons}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function KellnerBerichtTabelle({ data }: { data: KellnerBerichtResponse }) {
  const maxUmsatz = Math.max(...data.zeilen.map(z => Math.abs(z.umsatzCent)), 1)

  if (data.zeilen.length === 0) {
    return <p className="text-sm text-ink-muted">Keine Daten für diesen Zeitraum.</p>
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {([
          { label: 'Kellner',       wert: data.zeilen.length,        fmt: (n: number) => String(n) },
          { label: 'Belege gesamt', wert: data.gesamt.anzahlBelege,  fmt: (n: number) => String(n) },
          { label: 'Umsatz gesamt', wert: data.gesamt.umsatzCent,    fmt: formatPreis },
          { label: 'Ø pro Kellner', wert: data.zeilen.length > 0 ? Math.round(data.gesamt.umsatzCent / data.zeilen.length) : 0, fmt: formatPreis },
        ] as const).map(k => (
          <div key={k.label} className="rounded-lg border border-line bg-panel p-4">
            <p className="text-xs text-ink-muted">{k.label}</p>
            <p className="mt-1 text-xl font-bold text-ink">{k.fmt(k.wert)}</p>
          </div>
        ))}
      </div>

      <div className="flex justify-end gap-3">
        <DruckenButtons
          dateiBasis={`bericht-kellner_${data.von}_${data.bis}`}
          titel="Kellner-Bericht"
          kassen={kassenText(data.kasseIds)}
          zeitraum={`${formatDatumAnzeige(data.von)} – ${formatDatumAnzeige(data.bis)}`}
          zeilen={() => [
            ['Kellner', 'Belege', 'Stornos', 'Bar (€)', 'Karte (€)', 'Umsatz (€)'],
            ...data.zeilen.map((z: KellnerBerichtZeile) => [
              z.kellner, String(z.anzahlBelege), String(z.anzahlStornos),
              centZuEuro(z.barCent), centZuEuro(z.karteCent), centZuEuro(z.umsatzCent),
            ]),
            ['Gesamt', String(data.gesamt.anzahlBelege), String(data.gesamt.anzahlStornos),
              centZuEuro(data.gesamt.barCent), centZuEuro(data.gesamt.karteCent), centZuEuro(data.gesamt.umsatzCent)],
          ]}
        />
      </div>

      <div className="rounded-lg border border-line bg-panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line bg-panel-2">
              <th className="px-4 py-3 text-left font-semibold text-ink">Kellner</th>
              <th className="px-4 py-3 text-right font-semibold text-ink">Belege</th>
              <th className="px-4 py-3 text-right font-semibold text-ink">Stornos</th>
              <th className="px-4 py-3 text-right font-semibold text-ink">Bar</th>
              <th className="px-4 py-3 text-right font-semibold text-ink">Karte</th>
              <th className="px-4 py-3 text-right font-semibold text-ink">Umsatz</th>
              <th className="px-4 py-3 w-28" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.zeilen.map((z: KellnerBerichtZeile) => {
              const anteil = Math.round(Math.abs(z.umsatzCent / maxUmsatz) * 100)
              return (
                <tr key={z.kellner} className="hover:bg-panel-2">
                  <td className="px-4 py-3 font-medium text-ink">{z.kellner}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink">{z.anzahlBelege}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink-muted">{z.anzahlStornos || '—'}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink">{formatPreis(z.barCent)}</td>
                  <td className="px-4 py-3 text-right font-mono text-ink">{formatPreis(z.karteCent)}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-ink">{formatPreis(z.umsatzCent)}</td>
                  <td className="px-4 py-3">
                    <div className="h-2 rounded-full bg-panel-2 overflow-hidden">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${anteil}%` }} />
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line-strong bg-panel-2 font-semibold">
              <td className="px-4 py-3 text-ink">Gesamt</td>
              <td className="px-4 py-3 text-right font-mono">{data.gesamt.anzahlBelege}</td>
              <td className="px-4 py-3 text-right font-mono text-ink-muted">{data.gesamt.anzahlStornos || '—'}</td>
              <td className="px-4 py-3 text-right font-mono">{formatPreis(data.gesamt.barCent)}</td>
              <td className="px-4 py-3 text-right font-mono">{formatPreis(data.gesamt.karteCent)}</td>
              <td className="px-4 py-3 text-right font-mono text-ink">{formatPreis(data.gesamt.umsatzCent)}</td>
              <td className="px-4 py-3" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Wochentag-Auswertung
// ---------------------------------------------------------------------------

const WOCHENTAG_NAMEN = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']
const WOCHENTAG_KURZ  = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']

interface WochentagZeile {
  tag:           number  // 0=Mo … 6=So (ISO)
  tage:          number  // Anzahl Tage mit diesem Wochentag im Zeitraum
  umsatzSumCent: number
  belegeSumme:   number
  umsatzAvgCent: number
}

function aggregiereNachWochentag(zeilen: { periode: string; umsatzCent: number; anzahlBelege: number }[]): WochentagZeile[] {
  const acc: WochentagZeile[] = Array.from({ length: 7 }, (_, i) => ({
    tag: i, tage: 0, umsatzSumCent: 0, belegeSumme: 0, umsatzAvgCent: 0,
  }))
  for (const z of zeilen) {
    // Wochentag des Geschäftstags, kalendarisch (UTC-Mittag) und nicht über die Ortszeit des Geräts
    const d = new Date(`${z.periode}T12:00:00Z`)
    const iso = (d.getUTCDay() + 6) % 7  // JS: 0=So → ISO: 0=Mo
    const eintrag = acc[iso]!
    eintrag.tage++
    eintrag.umsatzSumCent += z.umsatzCent
    eintrag.belegeSumme   += z.anzahlBelege
  }
  for (const e of acc) {
    e.umsatzAvgCent = e.tage > 0 ? Math.round(e.umsatzSumCent / e.tage) : 0
  }
  return acc
}

function WochentagKassenFilter({ kasseIds, onToggle }: { kasseIds: string[]; onToggle: (id: string) => void }) {
  const auth = getAuth()!
  if (auth.kassen.length <= 1) return null
  return (
    <div className="flex flex-wrap gap-2">
      {auth.kassen.map(k => (
        <button
          key={k.id}
          type="button"
          onClick={() => onToggle(k.id)}
          className={`px-3 py-1 rounded-full text-xs font-medium border transition ${
            kasseIds.includes(k.id)
              ? 'bg-brand-600 text-white border-brand-600'
              : 'bg-panel text-ink-muted border-line-strong hover:border-brand-400'
          }`}
        >
          {k.bezeichnung ?? k.kassenId}
        </button>
      ))}
    </div>
  )
}

function WochentagBericht() {
  const { kasseIds, toggleKasse } = useFilterState()
  // Festes 90-Tage-Fenster
  const [geladen, setGeladen] = useState(false)
  const datumBis  = heute()
  const datumVon  = addTage(datumBis, -89)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['bericht-wochentag', datumVon, datumBis, kasseIds],
    queryFn:  () => berichtApi.umsatz({ von: datumVon, bis: datumBis, gruppierung: 'tag', nurZielrechnungen: false, kasseIds }),
    enabled:  geladen,
  })

  const zeilen = data ? aggregiereNachWochentag(data.zeilen) : null
  const maxAvg = zeilen ? Math.max(...zeilen.map(z => z.umsatzAvgCent), 1) : 1
  const besterTag = zeilen ? zeilen.reduce((best, z) => z.umsatzAvgCent > best.umsatzAvgCent ? z : best, zeilen[0]!) : null

  return (
    <div className="space-y-6">
      {/* Kassen-Filter + Laden-Button */}
      <div className="rounded-lg border border-line bg-panel shadow-sm p-4 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <p className="text-sm font-semibold text-ink">Wochentag-Auswertung</p>
            <p className="text-xs text-ink-muted">Letzte 90 Tage ({formatDatumAnzeige(datumVon)} – {formatDatumAnzeige(datumBis)})</p>
          </div>
          <Button onClick={() => setGeladen(true)} disabled={isLoading}>
            {isLoading ? 'Wird geladen…' : geladen ? 'Aktualisieren' : 'Laden'}
          </Button>
        </div>

        {/* Kassen-Auswahl (falls mehrere) */}
        <WochentagKassenFilter kasseIds={kasseIds} onToggle={toggleKasse} />
      </div>

      {isError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error instanceof Error ? error.message : 'Fehler'}
        </div>
      )}

      {zeilen && (
        <>
          {/* Highlight: bester Tag */}
          {besterTag && besterTag.umsatzAvgCent > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Kachel
                label="Stärkster Wochentag"
                wert={WOCHENTAG_NAMEN[besterTag.tag]!}
                sub={`Ø ${formatPreis(besterTag.umsatzAvgCent)}`}
                hervor
              />
              <Kachel
                label="Gesamt (90 Tage)"
                wert={formatPreis(data!.gesamt.umsatzCent)}
                sub={`${data!.gesamt.anzahlBelege} Belege`}
              />
              <Kachel
                label="Ø pro Tag"
                wert={formatPreis(data!.gesamt.umsatzCent > 0
                  ? Math.round(data!.gesamt.umsatzCent / zeilen.filter(z => z.tage > 0).reduce((s, z) => s + z.tage, 0))
                  : 0)}
                sub="alle Öffnungstage"
              />
              <Kachel
                label="Auswertungszeitraum"
                wert="90 Tage"
                sub={`${formatDatumAnzeige(datumVon)} – ${formatDatumAnzeige(datumBis)}`}
              />
            </div>
          )}

          {/* Balkendiagramm Ø-Umsatz */}
          <div className="rounded-lg bg-panel shadow-sm border border-line overflow-hidden">
            <div className="px-4 py-3 bg-panel-2 border-b border-line flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Ø Umsatz pro Wochentag</h2>
              <ExportButtons
                dateiBasis={`wochentag_${datumVon}_${datumBis}`}
            titel="Wochentag-Auswertung"
            kassen={kassenText(data?.kasseIds)}
            zeitraum={`${formatDatumAnzeige(datumVon)} – ${formatDatumAnzeige(datumBis)}`}
                zeilen={() => {
                const kopfzeile = ['Wochentag', 'Anz. Tage', 'Ø Umsatz (€)', 'Gesamt (€)', 'Ø Belege']
                const datenzeilen = zeilen.map(z => [
                  WOCHENTAG_NAMEN[z.tag]!,
                  String(z.tage),
                  centZuEuro(z.umsatzAvgCent),
                  centZuEuro(z.umsatzSumCent),
                  z.tage > 0 ? (z.belegeSumme / z.tage).toFixed(1) : '0',
                ])
                  return [kopfzeile, ...datenzeilen]
                }}
              />
            </div>
            <div className="px-4 py-4 space-y-2">
              {zeilen.map(z => {
                const balken = maxAvg > 0 ? Math.max(z.umsatzAvgCent > 0 ? 4 : 0, Math.round((z.umsatzAvgCent / maxAvg) * 100)) : 0
                const istBester = z.tag === besterTag?.tag && z.umsatzAvgCent > 0
                return (
                  <div key={z.tag} className="flex items-center gap-3">
                    <span className={`text-xs font-semibold w-8 shrink-0 ${istBester ? 'text-brand-700' : 'text-ink-muted'}`}>
                      {WOCHENTAG_KURZ[z.tag]}
                    </span>
                    <div className="flex-1 h-7 bg-panel-2 rounded overflow-hidden">
                      <div
                        className={`h-full rounded transition-all ${istBester ? 'bg-brand-500' : 'bg-brand-300'}`}
                        style={{ width: `${balken}%` }}
                      />
                    </div>
                    <span className={`text-sm font-mono w-24 shrink-0 text-right ${z.umsatzAvgCent > 0 ? 'font-semibold text-ink' : 'text-ink-subtle'}`}>
                      {z.umsatzAvgCent > 0 ? formatPreis(z.umsatzAvgCent) : '—'}
                    </span>
                    <span className="text-xs text-ink-subtle w-16 shrink-0 text-right">
                      {z.tage > 0 ? `${z.tage} Tage` : ''}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Detail-Tabelle */}
          <div className="rounded-lg bg-panel shadow-sm border border-line overflow-x-auto">
            <div className="px-4 py-3 bg-panel-2 border-b border-line">
              <h2 className="text-sm font-semibold text-ink">Details nach Wochentag</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted border-b border-line">
                  <tr>
                    <th className="px-4 py-2 font-semibold">Wochentag</th>
                    <th className="px-4 py-2 font-semibold text-right">Tage erfasst</th>
                    <th className="px-4 py-2 font-semibold text-right">Ø Umsatz</th>
                    <th className="px-4 py-2 font-semibold text-right">Gesamt</th>
                    <th className="px-4 py-2 font-semibold text-right">Ø Belege</th>
                    <th className="px-4 py-2 font-semibold text-right">Anteil</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {zeilen.map(z => {
                    const gesamtSum = zeilen.reduce((s, z2) => s + z2.umsatzSumCent, 0)
                    const istBester = z.tag === besterDay(zeilen)
                    return (
                      <tr key={z.tag} className={`hover:bg-panel-2 ${istBester ? 'bg-brand-50' : ''}`}>
                        <td className="px-4 py-2.5 font-medium text-ink">{WOCHENTAG_NAMEN[z.tag]}</td>
                        <td className="px-4 py-2.5 text-right text-ink">{z.tage}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-ink">
                          {z.umsatzAvgCent > 0 ? formatPreis(z.umsatzAvgCent) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-ink-muted">
                          {z.umsatzSumCent > 0 ? formatPreis(z.umsatzSumCent) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right text-ink-muted">
                          {z.tage > 0 ? (z.belegeSumme / z.tage).toFixed(1) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right text-ink-muted text-xs">
                          {gesamtSum > 0 && z.umsatzSumCent > 0
                            ? `${Math.round((z.umsatzSumCent / gesamtSum) * 100)} %`
                            : '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function besterDay(zeilen: WochentagZeile[]): number {
  return zeilen.reduce((best, z) => z.umsatzAvgCent > best.umsatzAvgCent ? z : best, zeilen[0]!).tag
}
