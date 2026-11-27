import type { TischplanFarbe } from '@kassa/shared'

/** Füllung + Rahmen je Tischplan-Farbe (Editor, Assistent, Plan-Ansicht). */
export const TISCHPLAN_FARBE_BG: Record<TischplanFarbe, string> = {
  grau:   'bg-panel-2 border-line-strong',
  rot:    'bg-red-200 border-red-500',
  orange: 'bg-orange-200 border-orange-500',
  gelb:   'bg-yellow-200 border-yellow-500',
  gruen:  'bg-green-200 border-green-500',
  blau:   'bg-blue-200 border-blue-500',
  lila:   'bg-purple-200 border-purple-500',
  pink:   'bg-pink-200 border-pink-500',
}

/** Bühne/Bar: kräftige Schrift in der Farbe des Bandes, gut lesbar auf der hellen Füllung. */
export const TISCHPLAN_FARBE_TEXT: Record<TischplanFarbe, string> = {
  grau:   'text-ink',
  rot:    'text-red-900',
  orange: 'text-orange-900',
  gelb:   'text-yellow-900',
  gruen:  'text-green-900',
  blau:   'text-blue-900',
  lila:   'text-purple-900',
  pink:   'text-pink-900',
}
