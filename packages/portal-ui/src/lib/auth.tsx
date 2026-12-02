import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { beiAbmeldung, leseSitzung, speichereSitzung, type Sitzung } from './sitzung'

interface AuthWert {
  sitzung:  Sitzung | null
  anmelden: (s: Sitzung) => void
  abmelden: () => void
}

const AuthKontext = createContext<AuthWert | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [sitzung, setSitzung] = useState<Sitzung | null>(() => leseSitzung())
  const queryClient = useQueryClient()

  const abmelden = useCallback(() => {
    speichereSitzung(null)
    setSitzung(null)
    queryClient.clear() // keine Daten der alten Sitzung im Speicher lassen
  }, [queryClient])

  const anmelden = useCallback((s: Sitzung) => {
    speichereSitzung(s)
    setSitzung(s)
  }, [])

  // Lehnt der Server die Sitzung ab (abgelaufen), wird hier abgemeldet
  useEffect(() => beiAbmeldung(abmelden), [abmelden])

  const wert = useMemo(() => ({ sitzung, anmelden, abmelden }), [sitzung, anmelden, abmelden])
  return <AuthKontext.Provider value={wert}>{children}</AuthKontext.Provider>
}

export function useAuth(): AuthWert {
  const wert = useContext(AuthKontext)
  if (!wert) throw new Error('useAuth braucht den AuthProvider')
  return wert
}
