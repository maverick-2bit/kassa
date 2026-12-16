// SW nur im Produktions-Build (Dev: Stale-Code-Falle → Alt-Registrierungen entfernen).
// Versionierte URL: neue App-Version ⇒ neuer SW ⇒ frische, versionierte Caches.
if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    navigator.serviceWorker.register(`/sw.js?v=${__APP_VERSION__}`).catch(() => { /* silent */ })
  } else {
    navigator.serviceWorker.getRegistrations()
      .then(regs => regs.forEach(r => { void r.unregister() }))
      .catch(() => { /* silent */ })
  }
}

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './index.css'
import { App } from './App'
import { uebernimmEinrichtungsLink } from './lib/kasse'

// Einrichtungs-QR eines anderen Betriebs: die alte Zuordnung dieses Handys weicht, bevor die Seite startet
uebernimmEinrichtungsLink(window.location.search)

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 10_000 },
    // Ohne Netz NICHT still anhalten (Knopf drehte endlos): sofort senden, dann scheitert es sichtbar
    mutations: { networkMode: 'always' },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
