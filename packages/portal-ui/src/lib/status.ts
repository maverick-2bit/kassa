/**
 * Darstellung von Status und Gründen (Farben als Tailwind-Klassen, Texte aus shared).
 */

import type { BoxGrund, BoxStatus } from '@kassa/shared'

export interface StatusStil {
  /** Farbiger Punkt */
  punkt: string
  /** Plakette (Hintergrund + Schrift) */
  plakette: string
}

export const STATUS_STIL: Record<BoxStatus, StatusStil> = {
  ok:       { punkt: 'bg-green-500',  plakette: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300' },
  warnung:  { punkt: 'bg-amber-500',  plakette: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300' },
  kritisch: { punkt: 'bg-red-600',    plakette: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300' },
  offline:  { punkt: 'bg-slate-500',  plakette: 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200' },
  neu:      { punkt: 'bg-blue-500',   plakette: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300' },
}

export const GRUND_STIL: Record<BoxGrund['stufe'], { symbol: string; text: string; name: string }> = {
  kritisch: { symbol: '●', text: 'text-red-700 dark:text-red-400',     name: 'Kritisch' },
  warnung:  { symbol: '▲', text: 'text-amber-700 dark:text-amber-400', name: 'Warnung' },
  info:     { symbol: 'ⓘ', text: 'text-ink-muted',                     name: 'Hinweis' },
}

/** Reihenfolge der Kacheln in der Zusammenfassung */
export const STATUS_REIHENFOLGE: readonly BoxStatus[] = ['ok', 'warnung', 'kritisch', 'offline', 'neu']
