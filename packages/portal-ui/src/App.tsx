import { BrowserRouter, Link, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { Knopf } from './components/ui'
import { LoginPage } from './pages/LoginPage'
import { UebersichtPage } from './pages/UebersichtPage'
import { BoxPage } from './pages/BoxPage'

/** Alles außer der Anmeldung braucht eine Sitzung. */
function Geschuetzt() {
  const { sitzung, abmelden } = useAuth()
  if (!sitzung) return <Navigate to="/anmelden" replace />
  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Link to="/" className="text-base font-bold text-ink">Kassa Serviceportal</Link>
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
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
