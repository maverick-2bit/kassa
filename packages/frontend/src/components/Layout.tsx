import { Suspense, useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useNavigate, useLocation, Link } from 'react-router-dom'
import { getTheme, toggleTheme, type ThemeMode } from '../lib/theme'
import { useQueries } from '@tanstack/react-query'
import { clearAuth, getAuth, hasBerechtigung, hasModul, istPinKonto } from '../lib/auth'
import { PasswortAendernDialog, PasswortPflichtSeite } from './PasswortAendern'
import { getKasseIdentity } from '../lib/kasse'
import { KASSEN_ANSICHT } from '../lib/kassenWechsel'
import { setKassenLeistenAusgeblendet, useKassenLeistenAusgeblendet } from '../lib/kassenLeisten'
import { kasseApi } from '../lib/api'
import { useTagesRegelSync } from '../lib/useTagesRegelSync'
import { KdsToasts } from './KdsToasts'
import { KdsNachrichten } from './KdsNachrichten'
import { OfflineStatusBar } from './OfflineStatusBar'
import { UpdateHinweis } from './UpdateHinweis'
import { KassenUmschalter, useUmschaltKassen } from './KassenUmschalter'
import { MandantenUmschalter } from './MandantenUmschalter'
import { SeeStatusBanner } from './SeeStatusBanner'
import { FoStatusBanner } from './FoStatusBanner'
import { GeraetSichernBanner } from './GeraetSichern'
import { ErrorBoundary } from './ErrorBoundary'
import { HilfeKnopf } from './HilfeFenster'

/** Einklapp-Zustand der Kopfleiste, pro Gerät (Standard: ausgeklappt). */
const KOPFLEISTE_KEY = 'kassa:kopfleisteEingeklappt'

function ladeEingeklappt(): boolean {
  try { return localStorage.getItem(KOPFLEISTE_KEY) === '1' } catch { return false }
}

// Browser-Vollbild (Standard + WebKit-Präfix für ältere Safari/iPad)
type VollbildDoc = Document & {
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}
type VollbildEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }

function vollbildElement(): Element | null {
  const d = document as VollbildDoc
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null
}

async function vollbildStarten(): Promise<boolean> {
  const el = document.documentElement as VollbildEl
  try {
    if (el.requestFullscreen)            { await el.requestFullscreen(); return true }
    if (el.webkitRequestFullscreen)      { await el.webkitRequestFullscreen(); return true }
  } catch { /* vom Browser abgelehnt — Leisten bleiben trotzdem eingeklappt */ }
  return false
}

async function vollbildBeenden(): Promise<void> {
  const d = document as VollbildDoc
  try {
    if (d.exitFullscreen)            await d.exitFullscreen()
    else if (d.webkitExitFullscreen) await d.webkitExitFullscreen()
  } catch { /* ignorieren */ }
}

export function Layout() {
  // Erstpasswort: zuerst ein eigenes festlegen — vorher lehnt der Server alles andere ab, deshalb wird die übrige
  // Oberfläche (Kopfleiste, Hinweise, Seite) gar nicht erst aufgebaut
  if (getAuth()?.user.passwortAendern) return <PasswortPflichtSeite />
  return <LayoutInhalt />
}

function LayoutInhalt() {
  const location = useLocation()
  // Kassier-Ansichten (Kasse, offener Tisch; KASSEN_ANSICHT in lib/kassenWechsel.ts) füllen ab lg genau den
  // Bildschirm: Kopfleiste und Statuszeile stehen fest, dazwischen teilt die Seite die Höhe selbst auf —
  // Artikel-Raster und Warenkorb scrollen in sich, die Seite nicht. So liegen Bar/Karte/Leeren/Bonieren im
  // Bild, egal wie hoch die Kopfleiste gerade ist (voll ausgebautes Menü bricht zweizeilig um) und ob
  // darüber ein Hinweis steht; nichts gleitet beim Scrollen unter die Kopfleiste.
  const kassenAnsicht = KASSEN_ANSICHT.test(location.pathname)
  // Tagesbeginn (Geschäftstag) aktuell halten; bei einer Änderung startet die Seite neu (Key)
  const regelVersion = useTagesRegelSync()
  const [eingeklappt, setEingeklappt] = useState<boolean>(ladeEingeklappt)
  const kopfleisteUmschalten = (wert: boolean) => {
    setEingeklappt(wert)
    try { localStorage.setItem(KOPFLEISTE_KEY, wert ? '1' : '0') } catch { /* ignorieren */ }
  }
  const leistenAus = useKassenLeistenAusgeblendet()

  // Vollbild: Browser-Vollbild + Kopfleiste und Zusatzleisten eingeklappt. Beim
  // Beenden (Knopf oder Esc/Wischgeste des Browsers) kommt der vorherige Zustand zurück.
  const [vollbild, setVollbild] = useState<boolean>(() => !!vollbildElement())
  const vorherRef = useRef<{ kopf: boolean; leisten: boolean } | null>(null)
  const eingeklapptRef = useRef(eingeklappt)
  const leistenAusRef  = useRef(leistenAus)
  eingeklapptRef.current = eingeklappt
  leistenAusRef.current  = leistenAus

  const wiederherstellen = () => {
    setVollbild(false)
    if (vorherRef.current) {
      kopfleisteUmschalten(vorherRef.current.kopf)
      setKassenLeistenAusgeblendet(vorherRef.current.leisten)
      vorherRef.current = null
    }
  }

  useEffect(() => {
    const handler = () => {
      const aktiv = !!vollbildElement()
      if (aktiv) setVollbild(true)
      else wiederherstellen()
    }
    document.addEventListener('fullscreenchange', handler)
    document.addEventListener('webkitfullscreenchange', handler)
    return () => {
      document.removeEventListener('fullscreenchange', handler)
      document.removeEventListener('webkitfullscreenchange', handler)
    }
    // kopfleisteUmschalten ist stabil genug (setzt nur State + localStorage)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const vollbildUmschalten = () => {
    if (vollbild) {
      // Echtes Vollbild: der fullscreenchange-Handler stellt den Zustand wieder her
      if (vollbildElement()) void vollbildBeenden()
      else wiederherstellen()
      return
    }
    // Zustand merken und Leisten einklappen — auch wenn der Browser kein Vollbild kann (z. B. iPhone)
    vorherRef.current = { kopf: eingeklapptRef.current, leisten: leistenAusRef.current }
    kopfleisteUmschalten(true)
    setKassenLeistenAusgeblendet(true)
    setVollbild(true)
    void vollbildStarten()
  }

  return (
    <div className={kassenAnsicht ? 'min-h-screen flex flex-col lg:h-dvh lg:min-h-0' : 'min-h-screen flex flex-col'}>
      <OfflineStatusBar />
      <SeeStatusBanner />
      <FoStatusBanner />
      <GeraetSichernBanner />
      <Header
        eingeklappt={eingeklappt}
        onUmschalten={kopfleisteUmschalten}
        vollbild={vollbild}
        onVollbild={vollbildUmschalten}
      />
      <main className={kassenAnsicht ? 'flex-1 lg:min-h-0 lg:overflow-y-auto' : 'flex-1'}>
        {/* ErrorBoundary pro Route: ein Defekt in einer Seite legt nicht die
            ganze Kasse lahm; Header/Nav bleiben bedienbar. resetKey=Pfad sorgt
            dafuer, dass der Fehler beim Wegnavigieren verschwindet. */}
        <ErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={
            <div className="flex items-center justify-center py-20">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-ink-muted" />
            </div>
          }>
            <Outlet key={regelVersion} />
          </Suspense>
        </ErrorBoundary>
      </main>
      {!eingeklappt && (
        <footer className="border-t border-line py-2 text-center">
          <StatusZeile />
        </footer>
      )}
      <KdsToasts kassenAnsicht={kassenAnsicht} />
      <KdsNachrichten />
    </div>
  )
}

/**
 * Statuszeile am unteren Rand: Version · Mandant · aktive Kasse — damit bei
 * mehreren Kassen sofort sichtbar ist, an welcher Kassa man gerade arbeitet.
 * (Kassen-Identität wird wie überall nicht-reaktiv gelesen; der Kassenwechsel
 * in den Einstellungen lädt die Seite ohnehin neu.)
 */
function StatusZeile() {
  const auth     = getAuth()
  const identity = getKasseIdentity()
  const kasse    = auth && identity ? auth.kassen.find(k => k.id === identity.kasseId) : null
  return (
    <span className="text-[11px] text-ink-subtle select-none">
      <Link to="/einstellungen?bereich=system" title="Aktualisierung & System" className="hover:text-ink hover:underline">
        Kassa v{__APP_VERSION__}
      </Link>
      {auth && <> · <span data-testid="status-mandant">{auth.mandant.firmenname}</span></>}
      {kasse && <> · Kasse: <span className="font-mono" data-testid="status-kasse">{kasse.bezeichnung || kasse.kassenId}</span></>}
    </span>
  )
}

type NavEintrag = { to: string; label: string }
type NavGruppe  = { label: string; items: NavEintrag[] }

/** Nav-Struktur aufbauen — jeder Eintrag nur, wenn Berechtigung + Modul passen. */
function baueNavGruppen(): NavGruppe[] {
  const b = hasBerechtigung
  const m = hasModul
  const wenn = (cond: boolean, to: string, label: string): NavEintrag | null =>
    cond ? { to, label } : null
  const gruppe = (label: string, items: (NavEintrag | null)[]): NavGruppe =>
    ({ label, items: items.filter((x): x is NavEintrag => x !== null) })

  return [
    gruppe('Verkauf', [
      wenn(b('tische') && m('gastro'),         '/tische',         'Tische'),
      wenn(b('kasse'),                          '/kasse',          'Kasse'),
      wenn(b('kasse'),                          '/gutscheine',     'Gutscheine'),
      wenn(b('kasse') && m('mergeport'),        '/lieferungen',    'Lieferungen'),
      wenn(b('kasse') && m('reservierungen'),   '/reservierungen', 'Reservierungen'),
      wenn(b('kasse') && m('angebote'),         '/angebote',       'Angebote'),
      wenn(b('kasse') && m('angebote'),         '/auftraege',      'Aufträge'),
      wenn(b('kasse') && m('angebote'),         '/beleg-archiv',   'Auftragsbelege'),
      wenn(b('kasse') && m('angebote'),         '/wartungsvertraege', 'Wartungsverträge'),
      wenn(b('kasse') && m('sbTerminal'),       '/sb-bestellungen', 'SB-Bestellungen'),
    ]),
    gruppe('Tickets', [
      wenn(b('tickets') && m('tickets'), '/tickets', 'Events & Tickets'),
    ]),
    gruppe('Artikel & Lager', [
      wenn(b('artikel.verwalten'), '/artikel',      'Artikel'),
      wenn(b('artikel.verwalten'), '/wareneingang', 'Wareneingang'),
      wenn(b('artikel.verwalten'), '/eingangsrechnungen', 'Eingangsrechnungen'),
      wenn(b('artikel.verwalten'), '/lagerstand',   'Lagerstand'),
      wenn(b('artikel.verwalten'), '/inventur',     'Inventur'),
      wenn(b('artikel.verwalten'), '/lagerbuchungen', 'Schwund & Korrektur'),
      wenn(b('artikel.verwalten'), '/modifikatoren', 'Optionen'),
      wenn(b('artikel.verwalten'), '/preisregeln',  'Aktionen'),
      wenn(b('artikel.verwalten'), '/preislisten',  'Preislisten'),
      wenn(b('artikel.verwalten'), '/bestellliste', 'Bestellliste'),
      wenn(b('artikel.verwalten'), '/einkaufsbestellungen', 'Bestellungen'),
      wenn(b('artikel.verwalten'), '/lieferanten',  'Lieferanten'),
      wenn(b('artikel.verwalten'), '/uebernahme',   'Datenübernahme'),
    ]),
    gruppe('Kunden', [
      wenn(b('kunden.verwalten'), '/kunden',        'Kunden'),
      wenn(b('kunden.verwalten'), '/offene-posten', 'Offene Posten'),
    ]),
    gruppe('Auswertung', [
      wenn(b('belege.lesen'),   '/belege',        'Belege'),
      wenn(b('belege.lesen'),   '/tagesabschluss', 'Abschluss'),
      wenn(b('belege.lesen'),   '/berichte',      'Berichte'),
      wenn(b('einstellungen'),  '/kassenbuch',    'Kassenbuch'),
    ]),
    gruppe('Personal', [
      wenn(b('einstellungen') && m('zeiterfassung'), '/zeiterfassung', 'Zeiterfassung'),
      wenn(b('einstellungen') && m('zeiterfassung'), '/dienstplan',    'Dienstplan'),
      wenn(b('user.verwalten'),                       '/benutzer',      'Benutzer'),
    ]),
    gruppe('Einstellungen', [
      wenn(b('einstellungen'),                    '/einstellungen',     'Einstellungen'),
      wenn(b('einstellungen'),                    '/pos-konfiguration', 'POS-Konfig'),
      wenn(b('einstellungen'),                    '/dep-export',        'DEP-Export'),
      wenn(b('einstellungen'),                    '/bmd-export',        'BMD-Export'),
      wenn(b('einstellungen'),                    '/werbefolien',       'Werbefolien'),
      wenn(b('einstellungen'),                    '/finanzpruefung',    'Finanzprüfung'),
      wenn(b('einstellungen'),                    '/module',            'Module'),
    ]),
  ].filter(g => g.items.length > 0)
}

function Header({ eingeklappt, onUmschalten, vollbild, onVollbild }: {
  eingeklappt: boolean
  onUmschalten: (wert: boolean) => void
  vollbild:    boolean
  onVollbild:  () => void
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const auth     = getAuth()
  const [offen, setOffen] = useState<string | null>(null)
  const [passwortOffen, setPasswortOffen] = useState(false)
  const navRef = useRef<HTMLElement>(null)
  // Mehrere Kassen an diesem Gerät: Schnellumschalter statt der festen Kassen-Angabe (eingeklappte Kopfleiste)
  const umschaltKassen = useUmschaltKassen()

  // Dropdown schließen bei Navigation und bei Klick außerhalb der Nav
  useEffect(() => { setOffen(null) }, [location.pathname])
  useEffect(() => {
    if (!offen) return
    const handler = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOffen(null)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [offen])

  const logout = () => {
    clearAuth()
    navigate('/login')
  }

  const gruppen = auth ? baueNavGruppen() : []

  // Handy: die Menüleiste passt nicht in eine Zeile — ☰ klappt die Menüpunkte untereinander auf
  const schmal = useSchmal()
  const [mobilOffen, setMobilOffen] = useState(false)
  useEffect(() => { setMobilOffen(false) }, [location.pathname])

  if (eingeklappt && auth) {
    const identity = getKasseIdentity()
    const kasse    = identity ? auth.kassen.find(k => k.id === identity.kasseId) : null
    return (
      <header className="bg-header text-white border-b border-black/20 sticky top-0 z-20">
        <div className="px-4 py-1 flex items-center gap-4">
          <button
            type="button"
            onClick={() => onUmschalten(false)}
            className="text-xs text-white/70 hover:text-white px-2 py-1 rounded hover:bg-white/10"
            title="Kopfleiste aufklappen"
          >
            ☰ Menü
          </button>
          <button
            type="button"
            onClick={onVollbild}
            className="text-xs text-white/70 hover:text-white px-2 py-1 rounded hover:bg-white/10"
            title={vollbild ? 'Vollbild beenden' : 'Vollbild'}
          >
            {vollbild ? '⤡ Vollbild beenden' : '⤢ Vollbild'}
          </button>
          <div className="flex-1" />
          <span className="hidden sm:inline text-xs text-white/70 select-none">
            {auth.user.name}
            {kasse && umschaltKassen.length < 2 && <> · Kasse: <span className="font-mono">{kasse.bezeichnung || kasse.kassenId}</span></>}
          </span>
          <HilfeKnopf />
          <MandantenUmschalter kompakt />
          <KassenUmschalter kompakt />
          <UpdateHinweis>{null}</UpdateHinweis>
        </div>
      </header>
    )
  }

  if (schmal && auth) {
    return (
      <header className="bg-header text-white border-b border-black/20 sticky top-0 z-20" data-testid="kopf-schmal">
        <div className="px-3 py-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMobilOffen(o => !o)}
            aria-expanded={mobilOffen}
            aria-label={mobilOffen ? 'Menü schließen' : 'Menü öffnen'}
            data-testid="mobil-menue-knopf"
            className="flex h-10 items-center gap-2 rounded-md px-2 text-white hover:bg-white/10"
          >
            <span className="text-xl leading-none" aria-hidden="true">{mobilOffen ? '✕' : '☰'}</span>
            <span className="font-semibold">Kassa</span>
          </button>
          <div className="flex-1 min-w-0" />
          <JahresbelegHeaderChip />
          <UpdateHinweis>{null}</UpdateHinweis>
          <HilfeKnopf />
        </div>
        {mobilOffen && (
          <div
            className="border-t border-white/15 px-3 pb-4 max-h-[calc(100dvh-3.5rem)] overflow-y-auto overscroll-contain"
            data-testid="mobil-menue"
          >
            <div className="flex items-center gap-3 py-3 border-b border-white/15">
              <div className="flex-1 min-w-0 text-sm">
                {istPinKonto(auth.user.email)
                  ? <p className="font-medium text-white truncate">{auth.user.name}</p>
                  : (
                    <button
                      type="button"
                      onClick={() => setPasswortOffen(true)}
                      className="font-medium text-white hover:underline truncate"
                      data-testid="kopf-benutzer"
                    >
                      {auth.user.name} · Passwort ändern
                    </button>
                  )}
                <MandantenUmschalter />
              </div>
              <ThemeToggle />
            </div>
            <div className="pt-2">
              <KassenUmschalter />
            </div>
            {hasBerechtigung('belege.lesen') && (
              <div className="pt-2">
                <MobilLink to="/dashboard">Dashboard</MobilLink>
              </div>
            )}
            {gruppen.map(g => (
              <div key={g.label} className="pt-3">
                <p className="px-2 text-[11px] font-semibold uppercase tracking-wide text-white/50">{g.label}</p>
                <div className="mt-1 grid grid-cols-2 gap-1">
                  {g.items.map(i => <MobilLink key={i.to} to={i.to}>{i.label}</MobilLink>)}
                </div>
              </div>
            ))}
            <div className="mt-4 flex gap-2 border-t border-white/15 pt-3">
              <button
                type="button"
                onClick={() => { setMobilOffen(false); onVollbild() }}
                className="flex-1 rounded-md bg-white/10 px-3 py-2 text-sm text-white hover:bg-white/20"
              >
                ⤢ Vollbild
              </button>
              <button
                type="button"
                onClick={logout}
                className="flex-1 rounded-md bg-white/10 px-3 py-2 text-sm text-white hover:bg-white/20"
              >
                Abmelden
              </button>
            </div>
          </div>
        )}
        <PasswortAendernDialog open={passwortOffen} onClose={() => setPasswortOffen(false)} />
      </header>
    )
  }

  return (
    <header className="bg-header text-white border-b border-black/20 sticky top-0 z-20">
      <div className="px-4 py-3 flex items-center gap-4">
        <div className="flex items-center gap-2 shrink-0 h-8">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 text-white">
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h18v4H3zM3 11h18v10H3zM7 15h2M7 18h2"/>
            </svg>
          </span>
          <span className="font-semibold text-white">Kassa</span>
        </div>
        {auth && (
          <nav ref={navRef} className="flex flex-wrap items-center gap-1 flex-1 min-w-0">
            {hasBerechtigung('belege.lesen') && <NavItem to="/dashboard">Dashboard</NavItem>}
            {gruppen.map(g => (
              <NavGruppeMenu
                key={g.label}
                gruppe={g}
                offen={offen === g.label}
                onToggle={() => setOffen(o => (o === g.label ? null : g.label))}
              />
            ))}
            {/* Kassen-Umschalter als letztes Menü-Element (rechtsbündig): er belegt freien Platz in der letzten
                Zeile, statt die rechte Seite zu verbreitern und die Kopfleiste früher umbrechen zu lassen. */}
            <KassenUmschalter className="ml-auto" />
          </nav>
        )}
        {!auth && <div className="flex-1" />}
        {auth && (
          <div className="flex items-center gap-3 shrink-0 h-8">
            <JahresbelegHeaderChip />
            <ThemeToggle />
            {/* Klickbares Versions-Badge → Einstellungen → System (Aktualisierung).
                Steht eine neue Version bereit, tritt „Neu laden" an seine Stelle. */}
            <UpdateHinweis>
              <Link
                to="/einstellungen?bereich=system"
                title="Aktualisierung & System"
                className="hidden sm:inline text-[10px] font-mono text-white/60 select-none bg-white/10 px-1.5 py-0.5 rounded hover:bg-white/20 hover:text-white transition"
              >
                ⟳ v{__APP_VERSION__}
              </Link>
            </UpdateHinweis>
            <div className="text-right text-xs">
              {istPinKonto(auth.user.email)
                ? <p className="font-medium text-white">{auth.user.name}</p>
                : (
                  <button
                    type="button"
                    onClick={() => setPasswortOffen(true)}
                    className="font-medium text-white hover:underline"
                    title="Passwort ändern"
                    data-testid="kopf-benutzer"
                  >
                    {auth.user.name}
                  </button>
                )}
              <MandantenUmschalter />
            </div>
            <PasswortAendernDialog open={passwortOffen} onClose={() => setPasswortOffen(false)} />
            <HilfeKnopf />
            <button
              type="button"
              onClick={logout}
              className="text-xs text-white/70 hover:text-white px-2 py-1 rounded hover:bg-white/10"
              title="Abmelden"
            >
              Abmelden
            </button>
            <button
              type="button"
              onClick={onVollbild}
              className="flex h-8 items-center justify-center rounded-md px-2 text-xs text-white/70 hover:text-white hover:bg-white/10"
              title="Vollbild: Browserleiste, Menü und Zusatzleisten ausblenden"
            >
              ⤢ Vollbild
            </button>
            <button
              type="button"
              onClick={() => onUmschalten(true)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-white/70 hover:text-white hover:bg-white/10"
              title="Kopfleiste einklappen"
              aria-label="Kopfleiste einklappen"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </header>
  )
}

/**
 * Kleiner Warnchip im Header, der erscheint, sobald für mindestens eine Kasse
 * kein Jahresbeleg für das laufende Kalenderjahr existiert.
 * Zeigt nur eine Warnung — kein Laden-Spinner — um den Header nicht zu stören.
 */
function JahresbelegHeaderChip() {
  const auth      = getAuth()
  const kassen    = auth?.kassen ?? []
  const darfSehen = hasBerechtigung('belege.lesen')

  // useQueries muss immer aufgerufen werden (Rules of Hooks).
  // enabled: false verhindert tatsächliche Requests, wenn keine Berechtigung.
  const results = useQueries({
    queries: kassen.map(k => ({
      queryKey:        ['jahresbeleg-status', k.id],
      queryFn:         () => kasseApi.getJahresbelegStatus(k.id),
      staleTime:       5 * 60_000,
      refetchInterval: 60_000,
      enabled:         darfSehen,
    })),
  })

  if (!darfSehen || kassen.length === 0) return null

  const anyFaellig = results.some(r => r.data?.jahresbelegFaellig === true)
  if (!anyFaellig) return null

  const tagDesJahres =
    Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 1).getTime()) / 86_400_000) + 1
  const ueberfaellig = tagDesJahres > 7

  return (
    <Link
      to="/belege"
      title="Jahresbeleg fällig — Zur Belegseite"
      className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold transition ${
        ueberfaellig
          ? 'bg-red-100 text-red-700 hover:bg-red-200'
          : 'bg-amber-100 text-amber-700 hover:bg-amber-200'
      }`}
    >
      <svg className="h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
      </svg>
      Jahresbeleg
    </Link>
  )
}

/** Schmaler Bildschirm (Handy): unter md — dort passt die Menüleiste nicht in eine Zeile */
const SCHMAL_ABFRAGE = '(max-width: 767px)'

function useSchmal(): boolean {
  const [schmal, setSchmal] = useState<boolean>(() => window.matchMedia?.(SCHMAL_ABFRAGE).matches === true)
  useEffect(() => {
    const mq = window.matchMedia?.(SCHMAL_ABFRAGE)
    if (!mq) return
    const aendern = () => setSchmal(mq.matches)
    aendern()
    mq.addEventListener('change', aendern)
    return () => mq.removeEventListener('change', aendern)
  }, [])
  return schmal
}

/** Eintrag im aufgeklappten Handy-Menü — groß genug zum Tippen */
function MobilLink({ to, children }: { to: string; children: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `block rounded-md px-2 py-2.5 text-sm transition ${
          isActive ? 'bg-white/20 text-white font-medium' : 'text-white/80 hover:text-white hover:bg-white/10'
        }`
      }
    >
      {children}
    </NavLink>
  )
}

function NavItem({ to, children }: { to: string; children: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `px-3 py-1.5 text-sm font-medium rounded-md transition shrink-0 whitespace-nowrap ${
          isActive
            ? 'bg-white/20 text-white'
            : 'text-white/70 hover:text-white hover:bg-white/10'
        }`
      }
    >
      {children}
    </NavLink>
  )
}

/** Gruppen-Menü in der Kopfleiste: Button + aufklappbares Dropdown mit den Einträgen. */
function NavGruppeMenu({ gruppe, offen, onToggle }: { gruppe: NavGruppe; offen: boolean; onToggle: () => void }) {
  const location = useLocation()
  const aktiv = gruppe.items.some(
    i => location.pathname === i.to || location.pathname.startsWith(i.to + '/'),
  )
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={onToggle}
        aria-haspopup="true"
        aria-expanded={offen}
        className={`flex items-center gap-1 px-3 py-1.5 text-sm font-medium rounded-md transition whitespace-nowrap ${
          aktiv || offen ? 'bg-white/20 text-white' : 'text-white/70 hover:text-white hover:bg-white/10'
        }`}
      >
        {gruppe.label}
        <svg className={`h-3.5 w-3.5 transition-transform ${offen ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z" clipRule="evenodd" />
        </svg>
      </button>
      {offen && (
        <div className="absolute left-0 top-full mt-1 min-w-[12rem] rounded-lg border border-line bg-panel shadow-lg py-1 z-30">
          {gruppe.items.map(i => (
            <NavLink
              key={i.to}
              to={i.to}
              className={({ isActive }) =>
                `block px-3 py-2 text-sm transition ${
                  isActive ? 'bg-brand-50 text-brand-700 font-medium' : 'text-ink hover:bg-panel-2'
                }`
              }
            >
              {i.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}

/** Hell/Dunkel-Umschalter für die Kopfleiste. */
function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(() => getTheme())
  return (
    <button
      type="button"
      onClick={() => setMode(toggleTheme())}
      title={mode === 'dark' ? 'Zu hellem Modus wechseln' : 'Zu dunklem Modus wechseln'}
      aria-label="Farbschema umschalten"
      className="flex h-8 w-8 items-center justify-center rounded-md border border-white/25 bg-white/10 text-white hover:bg-white/20 transition"
    >
      {mode === 'dark' ? (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="4" />
          <path strokeLinecap="round" d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />
        </svg>
      )}
    </button>
  )
}
