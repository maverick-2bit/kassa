import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App } from './App'
import { offlineManager } from './lib/offline'
import { sichereAktivesKonto } from './lib/kontoWechsel'
import { getAuth, getGeraetToken } from './lib/auth'
import { bitteUmDauerhaftenSpeicher } from './lib/dauerhafterSpeicher'
import { initTheme } from './lib/theme'
import { seeStatusNachAktion } from './lib/seeStatus'
import '@fontsource-variable/inter'
import './index.css'

// Theme (hell/dunkel) vor dem ersten Render setzen — kein Hell-Blitz
initTheme()

// Zoomen ist in der Kassa abgeschaltet (index.html, index.css) — nur nicht beim Beleg, den ein Gast per QR-Code öffnet
if (window.location.pathname.startsWith('/beleg/')) {
  document.documentElement.classList.add('zoom-erlaubt')
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1.0')
}

// Den gerade angemeldeten Mandanten in die Konten-Liste des Geräts aufnehmen (Anmeldungen aus der Zeit davor)
sichereAktivesKonto()

// Angemeldet oder freigegeben: den Browser bitten, die Daten zu behalten (Geräte-Merkmal, Offline-Verkäufe). Auch für
// Geräte, die seit Wochen angemeldet sind und deshalb nie durch die Anmeldung kommen.
if (getAuth() || getGeraetToken()) void bitteUmDauerhaftenSpeicher()

// Service Worker + Offline-Manager initialisieren
offlineManager.init().catch(console.warn)

const queryClient: QueryClient = new QueryClient({
  // Nach jedem Verkauf (und jeder anderen Aktion) den SEE-Status neu abfragen: ein Ausfall zeigt sich sofort
  mutationCache: seeStatusNachAktion(() => queryClient),
  defaultOptions: {
    // refetchOnWindowFocus: neue Einträge (auch aus anderen Fenstern/Tabs)
    // erscheinen automatisch, sobald man zum Fenster zurückkehrt — ohne Reload.
    queries: { retry: false, refetchOnWindowFocus: true },
    // networkMode 'always': Ohne Netz (navigator.onLine=false) hielt React Query jede Aktion still an — der Knopf
    // drehte endlos (z. B. Bonieren im Flugmodus). So geht sie sofort los: Der Service Worker puffert den Verkauf,
    // alles andere scheitert sichtbar mit „Keine Verbindung".
    mutations: { retry: false, networkMode: 'always' },
  },
})

const root = document.getElementById('root')
if (!root) throw new Error('Root-Element nicht gefunden')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
