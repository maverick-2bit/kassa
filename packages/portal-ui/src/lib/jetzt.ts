import { useEffect, useState } from 'react'

/** Die aktuelle Zeit, die sich regelmäßig erneuert — damit „vor 5 Minuten" nicht stehen bleibt. */
export function useJetzt(intervallMs = 30_000): Date {
  const [jetzt, setJetzt] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setJetzt(new Date()), intervallMs)
    return () => clearInterval(id)
  }, [intervallMs])
  return jetzt
}
