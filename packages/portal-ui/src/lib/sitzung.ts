/**
 * Die Sitzung im Browser und der gemeinsame API-Client.
 *
 * Die Sitzung liegt im sessionStorage: sie endet mit dem Tab bzw. Browser-Fenster und ist nicht für andere Tabs
 * sichtbar. Das ist für ein Verwaltungsportal gewollt — ein „dauerhaft angemeldet" gibt es nicht.
 */

import { erstelleClient } from './api'

const SCHLUESSEL = 'portal:sitzung'

export interface Sitzung {
  token: string
  email: string
}

export function leseSitzung(): Sitzung | null {
  try {
    const roh = sessionStorage.getItem(SCHLUESSEL)
    if (!roh) return null
    const s = JSON.parse(roh) as Partial<Sitzung>
    return typeof s.token === 'string' && typeof s.email === 'string' ? { token: s.token, email: s.email } : null
  } catch {
    return null
  }
}

export function speichereSitzung(sitzung: Sitzung | null): void {
  try {
    if (sitzung) sessionStorage.setItem(SCHLUESSEL, JSON.stringify(sitzung))
    else sessionStorage.removeItem(SCHLUESSEL)
  } catch { /* Speicher gesperrt: die Sitzung gilt dann nur bis zum nächsten Laden */ }
}

type Hoerer = () => void
const hoerer = new Set<Hoerer>()

/** Wird aufgerufen, wenn der Server die Sitzung ablehnt (abgelaufen/gesperrt). */
export function beiAbmeldung(fn: Hoerer): () => void {
  hoerer.add(fn)
  return () => { hoerer.delete(fn) }
}

export const api = erstelleClient({
  holeToken: () => leseSitzung()?.token ?? null,
  beiAbgemeldet: () => {
    speichereSitzung(null)
    hoerer.forEach(fn => fn())
  },
})
