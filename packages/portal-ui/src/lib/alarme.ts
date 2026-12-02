/**
 * Darstellung von Alarmen (rein).
 */

import type { Alarm, AlarmeAntwort } from '@kassa/shared'
import { vorZeit } from './zeit'

export interface Zaehler {
  kritisch:   number
  warnung:    number
  /** Offene Alarme, um die sich noch niemand gekümmert hat */
  unquittiert: number
  gesamt:     number
}

export function zaehleOffene(antwort: AlarmeAntwort | undefined): Zaehler {
  const offen = antwort?.offen ?? []
  return {
    kritisch:    offen.filter(a => a.stufe === 'kritisch').length,
    warnung:     offen.filter(a => a.stufe === 'warnung').length,
    unquittiert: offen.filter(a => a.quittiertAm === null).length,
    gesamt:      offen.length,
  }
}

/** Wo steht der Alarm in seinem Lebenslauf? Ein Satz für die Liste. */
export function alarmStand(a: Alarm, jetzt: Date): string {
  if (a.behobenAm) return `behoben ${vorZeit(a.behobenAm, jetzt)} (bestand seit ${vorZeit(a.erkanntAm, jetzt).replace(/^vor /, '')})`
  const teile: string[] = [`erkannt ${vorZeit(a.erkanntAm, jetzt)}`]
  teile.push(a.ausgeloestAm
    ? `gemeldet ${vorZeit(a.ausgeloestAm, jetzt)}`
    : 'noch nicht gemeldet (wird beobachtet, ob es von selbst weggeht)')
  if (a.quittiertAm) teile.push(`quittiert${a.quittiertVon ? ` von ${a.quittiertVon}` : ''} ${vorZeit(a.quittiertAm, jetzt)}`)
  return teile.join(' · ')
}

/** Kurztext für den Zähler in der Kopfzeile. */
export function zaehlerText(z: Zaehler): string {
  if (z.gesamt === 0) return 'keine'
  return z.kritisch > 0 ? `${z.gesamt} (${z.kritisch} kritisch)` : String(z.gesamt)
}
