/**
 * Filtern und Sortieren der Flottenübersicht (rein).
 */

import type { BetriebUebersicht, BoxKurz, BoxStatus, Uebersicht } from '@kassa/shared'

/** 'problem' = alles, was Aufmerksamkeit braucht (Warnung, kritisch, offline) */
export type StatusFilter = BoxStatus | 'alle' | 'problem'

export const PROBLEM_STATUS: readonly BoxStatus[] = ['warnung', 'kritisch', 'offline']

/** Dringlichkeit: höher = zuerst anzeigen. */
const SCHWERE: Record<BoxStatus, number> = { ok: 0, neu: 1, warnung: 2, kritisch: 3, offline: 4 }

export function statusSchwere(status: BoxStatus): number {
  return SCHWERE[status]
}

export function passtZumFilter(status: BoxStatus, filter: StatusFilter): boolean {
  if (filter === 'alle') return true
  if (filter === 'problem') return PROBLEM_STATUS.includes(status)
  return status === filter
}

export interface FilterOptionen {
  status: StatusFilter
  suche:  string
}

function enthaelt(text: string | null, suche: string): boolean {
  return text !== null && text.toLowerCase().includes(suche)
}

/**
 * Betriebe nach Status und Suchtext. Bei einem Statusfilter zeigt jeder Betrieb nur noch seine passenden Boxen
 * (ein Betrieb ohne passende Box fällt weg). Ohne Statusfilter bleiben auch Betriebe ohne Box sichtbar — ein eben
 * angelegter Betrieb soll nicht „verschwinden". Gesucht wird in Betriebsname, Notiz und Boxname; trifft der Betrieb,
 * bleiben alle seiner (passenden) Boxen, trifft nur eine Box, bleibt nur sie.
 */
export function filtereBetriebe(uebersicht: Uebersicht, opt: FilterOptionen): BetriebUebersicht[] {
  const suche = opt.suche.trim().toLowerCase()
  const ergebnis: BetriebUebersicht[] = []

  for (const betrieb of uebersicht.betriebe) {
    const betriebTrifft = suche === '' || enthaelt(betrieb.name, suche) || enthaelt(betrieb.notiz, suche)
    const boxen = betrieb.boxen.filter((b: BoxKurz) =>
      passtZumFilter(b.status, opt.status) && (betriebTrifft || enthaelt(b.name, suche)),
    )
    const sichtbar = opt.status === 'alle'
      ? betriebTrifft || boxen.length > 0
      : boxen.length > 0
    if (sichtbar) ergebnis.push({ ...betrieb, boxen: opt.status === 'alle' && betriebTrifft ? betrieb.boxen : boxen })
  }
  return ergebnis
}

/** Dringendste Betriebe zuerst, bei gleichem Status nach Name. Verändert die Eingabe nicht. */
export function sortiereNachDringlichkeit(betriebe: readonly BetriebUebersicht[]): BetriebUebersicht[] {
  return [...betriebe]
    .map(b => ({
      ...b,
      boxen: [...b.boxen].sort((x, y) => SCHWERE[y.status] - SCHWERE[x.status] || x.name.localeCompare(y.name, 'de')),
    }))
    .sort((a, b) => SCHWERE[b.status] - SCHWERE[a.status] || a.name.localeCompare(b.name, 'de'))
}
