import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './index.css'
import { App } from './App'
import { AuthProvider } from './lib/auth'
import { ApiError } from './lib/api'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Bei 4xx hilft ein Wiederholen nicht (abgemeldet, nicht gefunden); nur bei Netz-/Serverfehlern einmal
      retry: (versuche, err) => versuche < 1 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
      staleTime: 10_000,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
)
