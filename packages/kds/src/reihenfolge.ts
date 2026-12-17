import type { KdsBon } from './types'

/**
 * Bons in Eingangs-Reihenfolge: ältester zuerst (links oben), neuester zuletzt — die Küche arbeitet chronologisch ab.
 * Stabil: gleich alte Bons behalten ihre Reihenfolge.
 */
export function nachEingang(bons: readonly KdsBon[]): KdsBon[] {
  return [...bons].sort((a, b) => Date.parse(a.erstelltAt) - Date.parse(b.erstelltAt))
}
