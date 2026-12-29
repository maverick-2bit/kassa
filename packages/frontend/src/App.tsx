import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { Navigate, Route, BrowserRouter as Router, Routes, useNavigate } from 'react-router-dom'
import { Layout } from './components/Layout'
import { ErrorBoundary } from './components/ErrorBoundary'
import type { Berechtigung, MandantModul } from '@kassa/shared'
import { getAuth, hasBerechtigung, hasModul, setOnUnauthorized } from './lib/auth'

// ---------------------------------------------------------------------------
// Seiten werden per React.lazy code-gesplittet — jede Seite landet in einem
// eigenen Chunk, der erst beim Navigieren geladen wird. Das haelt das
// Initial-Bundle klein. Die Seiten exportieren named (kein default), daher das
// .then(m => ({ default: m.X }))-Mapping.
// ---------------------------------------------------------------------------
const lazyPage = <K extends string>(
  loader: () => Promise<Record<K, ComponentType>>,
  name: K,
) => lazy(() => loader().then(m => ({ default: m[name] })))

const SetupPage                 = lazyPage(() => import('./pages/SetupPage'), 'SetupPage')
const LoginPage                 = lazyPage(() => import('./pages/LoginPage'), 'LoginPage')
const PasswortNeuPage           = lazyPage(() => import('./pages/PasswortNeuPage'), 'PasswortNeuPage')
const KassePage                 = lazyPage(() => import('./pages/KassePage'), 'KassePage')
const ArtikelPage               = lazyPage(() => import('./pages/ArtikelPage'), 'ArtikelPage')
const BelegePage                = lazyPage(() => import('./pages/BelegePage'), 'BelegePage')
const EinstellungenPage         = lazyPage(() => import('./pages/EinstellungenPage'), 'EinstellungenPage')
const TischePage                = lazyPage(() => import('./pages/TischePage'), 'TischePage')
const TischTabPage              = lazyPage(() => import('./pages/TischTabPage'), 'TischTabPage')
const UserVerwaltungPage        = lazyPage(() => import('./pages/UserVerwaltungPage'), 'UserVerwaltungPage')
const TagesabschlussPage        = lazyPage(() => import('./pages/TagesabschlussPage'), 'TagesabschlussPage')
const BerichtePage              = lazyPage(() => import('./pages/BerichtePage'), 'BerichtePage')
const WareneingangPage          = lazyPage(() => import('./pages/WareneingangPage'), 'WareneingangPage')
const LagerstandPage            = lazyPage(() => import('./pages/LagerstandPage'), 'LagerstandPage')
const EingangsrechnungenPage   = lazyPage(() => import('./pages/EingangsrechnungenPage'), 'EingangsrechnungenPage')
const LagerbuchungenPage       = lazyPage(() => import('./pages/LagerbuchungenPage'), 'LagerbuchungenPage')
const InventurPage              = lazyPage(() => import('./pages/InventurPage'), 'InventurPage')
const OffenePostenPage          = lazyPage(() => import('./pages/OffenePostenPage'), 'OffenePostenPage')
const GutscheinPage             = lazyPage(() => import('./pages/GutscheinPage'), 'GutscheinPage')
const SbBestellungenPage        = lazyPage(() => import('./pages/SbBestellungenPage'), 'SbBestellungenPage')
const LieferungenPage           = lazyPage(() => import('./pages/LieferungenPage'), 'LieferungenPage')
const MandantenEinstellungenPage = lazyPage(() => import('./pages/MandantenEinstellungenPage'), 'MandantenEinstellungenPage')
const DashboardPage             = lazyPage(() => import('./pages/DashboardPage'), 'DashboardPage')
const KundenPage                = lazyPage(() => import('./pages/KundenPage'), 'KundenPage')
const AuftraegePage             = lazyPage(() => import('./pages/AuftraegePage'), 'AuftraegePage')
const AngebotePage              = lazyPage(() => import('./pages/AngebotePage'), 'AngebotePage')
const BelegArchivPage           = lazyPage(() => import('./pages/BelegArchivPage'), 'BelegArchivPage')
const WartungsvertraegePage     = lazyPage(() => import('./pages/WartungsvertraegePage'), 'WartungsvertraegePage')
const KassenbuchPage            = lazyPage(() => import('./pages/KassenbuchPage'), 'KassenbuchPage')
const PosKonfigPage             = lazyPage(() => import('./pages/PosKonfigPage'), 'PosKonfigPage')
const DepExportPage             = lazyPage(() => import('./pages/DepExportPage'), 'DepExportPage')
const FinanzpruefungPage        = lazyPage(() => import('./pages/FinanzpruefungPage'), 'FinanzpruefungPage')
const PruefungsansichtPage      = lazyPage(() => import('./pages/PruefungsansichtPage'), 'PruefungsansichtPage')
const OeffentlicherBelegPage    = lazyPage(() => import('./pages/OeffentlicherBelegPage'), 'OeffentlicherBelegPage')
const LieferantenPage           = lazyPage(() => import('./pages/LieferantenPage'), 'LieferantenPage')
const PreislistenPage           = lazyPage(() => import('./pages/PreislistenPage'), 'PreislistenPage')
const EinkaufBestellungenPage   = lazyPage(() => import('./pages/EinkaufBestellungenPage'), 'EinkaufBestellungenPage')
const DatenuebernahmePage       = lazyPage(() => import('./pages/DatenuebernahmePage'), 'DatenuebernahmePage')
const BestelllistePage          = lazyPage(() => import('./pages/BestelllistePage'), 'BestelllistePage')
const ModifikatorenPage         = lazyPage(() => import('./pages/ModifikatorenPage'), 'ModifikatorenPage')
const PreisregelnPage           = lazyPage(() => import('./pages/PreisregelnPage'), 'PreisregelnPage')
const ReservierungenPage        = lazyPage(() => import('./pages/ReservierungenPage'), 'ReservierungenPage')
const OnlineBuchungPage         = lazyPage(() => import('./pages/OnlineBuchungPage'), 'OnlineBuchungPage')
const ZeiterfassungPage         = lazyPage(() => import('./pages/ZeiterfassungPage'), 'ZeiterfassungPage')
const ExportPage                = lazyPage(() => import('./pages/ExportPage'), 'ExportPage')
const WerbefolienPage           = lazyPage(() => import('./pages/WerbefolienPage'), 'WerbefolienPage')
const DienstplanPage            = lazyPage(() => import('./pages/DienstplanPage'), 'DienstplanPage')
const TicketEventsPage          = lazyPage(() => import('./pages/TicketEventsPage'), 'TicketEventsPage')
const TicketEventPage           = lazyPage(() => import('./pages/TicketEventPage'), 'TicketEventPage')
const KeineBerechtigungPage     = lazyPage(() => import('./pages/KeineBerechtigungPage'), 'KeineBerechtigungPage')
const SelfCheckoutPage          = lazyPage(() => import('./pages/SelfCheckoutPage'), 'SelfCheckoutPage')

export function App() {
  return (
    <Router>
      <AppRoutes />
    </Router>
  )
}

/** Ladeanzeige, waehrend ein Seiten-Chunk nachgeladen wird. */
function SeitenLader() {
  return (
    <div className="flex h-screen w-full items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-300 border-t-gray-700" />
    </div>
  )
}

function AppRoutes() {
  const navigate = useNavigate()

  // Bei 401 → Redirect zu /login (global registriert)
  useEffect(() => {
    setOnUnauthorized(() => navigate('/login'))
  }, [navigate])

  return (
    <ErrorBoundary>
    <Suspense fallback={<SeitenLader />}>
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/passwort-neu" element={<PasswortNeuPage />} />
        <Route path="/buchung"      element={<OnlineBuchungPage />} />
        <Route path="/selfcheckout" element={<SelfCheckoutPage />} />
        <Route path="/pruefung/:token" element={<PruefungsansichtPage />} />
        <Route path="/beleg/:belegId"  element={<OeffentlicherBelegPage />} />
        <Route element={<Layout />}>
          <Route path="/dashboard"        element={<Require b="belege.lesen"                 ><DashboardPage /></Require>} />
          <Route path="/tische"         element={<Require b="tische"          m="gastro"   ><TischePage /></Require>} />
          <Route path="/tische/:tabId"  element={<Require b="tische"          m="gastro"   ><TischTabPage /></Require>} />
          <Route path="/kasse"          element={<Require b="kasse"                        ><KassePage /></Require>} />
          <Route path="/artikel"        element={<Require b="artikel.verwalten"            ><ArtikelPage /></Require>} />
          <Route path="/wareneingang"   element={<Require b="artikel.verwalten"            ><WareneingangPage /></Require>} />
          <Route path="/lagerstand"     element={<Require b="artikel.verwalten"            ><LagerstandPage /></Require>} />
          <Route path="/kds-zuordnung"  element={<Navigate to="/einstellungen?bereich=kassen#einrichtung-routing" replace />} />
          <Route path="/eingangsrechnungen" element={<Require b="artikel.verwalten"        ><EingangsrechnungenPage /></Require>} />
          <Route path="/lagerbuchungen" element={<Require b="artikel.verwalten"            ><LagerbuchungenPage /></Require>} />
          <Route path="/inventur"       element={<Require b="artikel.verwalten"            ><InventurPage /></Require>} />
          <Route path="/modifikatoren"    element={<Require b="artikel.verwalten"            ><ModifikatorenPage /></Require>} />
          <Route path="/preisregeln"      element={<Require b="artikel.verwalten"            ><PreisregelnPage /></Require>} />
          <Route path="/pos-konfiguration" element={<Require b="einstellungen"             ><PosKonfigPage /></Require>} />
          {/* Alte Adressen (Lesezeichen) → die gemeinsame Einrichtungs-Übersicht */}
          <Route path="/bonierdrucker"     element={<Navigate to="/einstellungen?bereich=kassen" replace />} />
          <Route path="/belege"         element={<Require b="belege.lesen"                 ><BelegePage /></Require>} />
          <Route path="/einstellungen"  element={<Require b="einstellungen"                ><EinstellungenPage /></Require>} />
          <Route path="/module"         element={<Require b="einstellungen"                ><MandantenEinstellungenPage /></Require>} />
          <Route path="/benutzer"       element={<Require b="user.verwalten"               ><UserVerwaltungPage /></Require>} />
          <Route path="/tagesabschluss" element={<Require b="belege.lesen"                 ><TagesabschlussPage /></Require>} />
          <Route path="/kassenbuch"     element={<Require b="einstellungen"                ><KassenbuchPage /></Require>} />
          <Route path="/berichte"       element={<Require b="belege.lesen"                 ><BerichtePage /></Require>} />
          <Route path="/kunden"         element={<Require b="kunden.verwalten"             ><KundenPage /></Require>} />
          <Route path="/angebote"       element={<Require b="kasse"            m="angebote"><AngebotePage /></Require>} />
          <Route path="/auftraege"      element={<Require b="kasse"            m="angebote"><AuftraegePage /></Require>} />
          <Route path="/beleg-archiv"   element={<Require b="kasse"            m="angebote"><BelegArchivPage /></Require>} />
          <Route path="/wartungsvertraege" element={<Require b="kasse"         m="angebote"><WartungsvertraegePage /></Require>} />
          <Route path="/offene-posten"  element={<Require b="kunden.verwalten"             ><OffenePostenPage /></Require>} />
          <Route path="/gutscheine"     element={<Require b="kasse"                        ><GutscheinPage /></Require>} />
          <Route path="/sb-bestellungen" element={<Require b="kasse"          m="sbTerminal"><SbBestellungenPage /></Require>} />
          <Route path="/lieferungen"     element={<Require b="kasse"            m="mergeport"      ><LieferungenPage /></Require>} />
          <Route path="/reservierungen"  element={<Require b="kasse"            m="reservierungen" ><ReservierungenPage /></Require>} />
          <Route path="/tickets"          element={<Require b="tickets"          m="tickets"        ><TicketEventsPage /></Require>} />
          <Route path="/tickets/:eventId" element={<Require b="tickets"          m="tickets"        ><TicketEventPage /></Require>} />
          <Route path="/zeiterfassung"   element={<Require b="einstellungen"    m="zeiterfassung"  ><ZeiterfassungPage /></Require>} />
          <Route path="/lieferanten"    element={<Require b="artikel.verwalten"            ><LieferantenPage /></Require>} />
          <Route path="/preislisten"    element={<Require b="artikel.verwalten"            ><PreislistenPage /></Require>} />
          <Route path="/einkaufsbestellungen" element={<Require b="artikel.verwalten"      ><EinkaufBestellungenPage /></Require>} />
          <Route path="/uebernahme"     element={<Require b="artikel.verwalten"            ><DatenuebernahmePage /></Require>} />
          <Route path="/bestellliste"   element={<Require b="artikel.verwalten"            ><BestelllistePage /></Require>} />
          <Route path="/dep-export"           element={<Require b="einstellungen"                ><DepExportPage /></Require>} />
          <Route path="/bmd-export"           element={<Require b="einstellungen"                ><ExportPage /></Require>} />
          <Route path="/werbefolien"           element={<Require b="einstellungen"                ><WerbefolienPage /></Require>} />
          <Route path="/dienstplan"            element={<Require b="einstellungen"    m="zeiterfassung" ><DienstplanPage /></Require>} />
          <Route path="/finanzpruefung"      element={<Require b="einstellungen"                ><FinanzpruefungPage /></Require>} />
          <Route path="/kassen-startseite"   element={<Navigate to="/einstellungen?bereich=kassen" replace />} />
          <Route path="/keine-berechtigung"  element={<OhneBerechtigung />} />
        </Route>
        <Route path="*" element={<Navigate to={getInitialRoute()} replace />} />
      </Routes>
    </Suspense>
    </ErrorBoundary>
  )
}

const KEINE_BERECHTIGUNG = '/keine-berechtigung'

function getInitialRoute(): string {
  // Niemand eingeloggt? → immer zur Anmeldung. Die Login-Seite bietet den
  // Weg zur Ersteinrichtung („Kasse einrichten") für neue Betriebe an.
  if (!getAuth()) {
    return '/login'
  }
  // Erste erreichbare Seite je nach Berechtigung + aktivem Modul
  if (hasBerechtigung('tische') && hasModul('gastro'))    return '/tische'
  if (hasBerechtigung('kasse'))                           return '/kasse'
  if (hasBerechtigung('belege.lesen'))                    return '/belege'
  if (hasBerechtigung('artikel.verwalten'))               return '/artikel'
  if (hasBerechtigung('einstellungen'))                   return '/einstellungen'
  if (hasBerechtigung('user.verwalten'))                  return '/benutzer'
  return KEINE_BERECHTIGUNG
}

/** Nur für Konten ohne jede Berechtigung — alle anderen (auch nach dem Freischalten) kommen auf ihre erste Seite */
function OhneBerechtigung() {
  const ziel = getInitialRoute()
  return ziel === KEINE_BERECHTIGUNG ? <KeineBerechtigungPage /> : <Navigate to={ziel} replace />
}

function Require({ b, m, children }: { b: Berechtigung; m?: MandantModul; children: React.ReactNode }) {
  if (!getAuth()) return <Navigate to="/login" replace />
  if (!hasBerechtigung(b)) return <Navigate to={getInitialRoute()} replace />
  if (m && !hasModul(m)) return <Navigate to={getInitialRoute()} replace />
  return <>{children}</>
}
