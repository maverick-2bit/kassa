import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from './lib/auth'
import { api } from './lib/sitzung'
import { zaehleOffene } from './lib/alarme'
import { Knopf } from './components/ui'
import { LoginPage } from './pages/LoginPage'
import { UebersichtPage } from './pages/UebersichtPage'
import { BoxPage } from './pages/BoxPage'
import { AlarmePage } from './pages/AlarmePage'
import { EinrichtungPage } from './pages/EinrichtungPage'

/** Navigationspunkt „Alarme" mit Zähler: rot, sobald etwas Kritisches offen ist. */
function AlarmLink() {
  const { data } = useQuery({ queryKey: ['alarme'], queryFn: () => api.alarme(), refetchInterval: 30_000 })
  const z = zaehleOffene(data)
  const farbe = z.kritisch > 0 ? 'bg-red-600 text-white' : z.gesamt > 0 ? 'bg-amber-500 text-white' : 'bg-panel-2 text-ink-muted'
  return (
    <NavLink to="/alarme" data-testid="nav-alarme"
      className={({ isActive }) => `inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold transition hover:bg-panel-2 ${isActive ? 'text-brand-700' : 'text-ink-muted'}`}>
      Alarme
      <span data-testid="alarm-zaehler" className={`min-w-[1.4rem] rounded-full px-1.5 text-center text-xs font-bold ${farbe}`}>{z.gesamt}</span>
    </NavLink>
  )
}

/** Alles außer der Anmeldung braucht eine Sitzung. */
function Geschuetzt() {
  const { sitzung, abmelden } = useAuth()
  if (!sitzung) return <Navigate to="/anmelden" replace />
  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-4">
            <Link to="/" className="text-base font-bold text-ink">Kassa Serviceportal</Link>
            <nav className="flex items-center gap-1" aria-label="Hauptmenü">
              <NavLink to="/" end className={({ isActive }) => `rounded-lg px-3 py-1.5 text-sm font-semibold transition hover:bg-panel-2 ${isActive ? 'text-brand-700' : 'text-ink-muted'}`}>Übersicht</NavLink>
              <AlarmLink />
              <NavLink to="/einrichtung" className={({ isActive }) => `rounded-lg px-3 py-1.5 text-sm font-semibold transition hover:bg-panel-2 ${isActive ? 'text-brand-700' : 'text-ink-muted'}`}>Einrichtung</NavLink>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-ink-muted sm:inline" data-testid="angemeldet-als">{sitzung.email}</span>
            <Knopf variante="sekundaer" onClick={abmelden} data-testid="abmelden">Abmelden</Knopf>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6"><Outlet /></main>
    </div>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/anmelden" element={<LoginPage />} />
        <Route element={<Geschuetzt />}>
          <Route path="/" element={<UebersichtPage />} />
          <Route path="/boxen/:id" element={<BoxPage />} />
          <Route path="/alarme" element={<AlarmePage />} />
          <Route path="/einrichtung" element={<EinrichtungPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
