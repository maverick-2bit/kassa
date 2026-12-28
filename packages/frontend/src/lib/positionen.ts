/** Positionszeilen im Formular (alles Text, wie getippt) ↔ Belegpositionen */

import type { AngebotPosition, Artikel, MwStSatz } from '@kassa/shared'
import { bruttoAusNetto, einzelpreis, formatMenge } from '@kassa/shared'
import type { SerialPos } from '../components/SerialAuswahlModal'

export interface Zeile {
  schluessel:     string
  artikelId?:     string
  artikelnummer?: string
  bezeichnung: string
  zusatz:      string
  menge:       string
  einheit:     string
  preis:       string
  rabatt:      string
  mwstSatz:    MwStSatz
  /** Bezug zur Auftragsposition und Nummern eines bestehenden Lieferscheins */
  auftragPos?:    number
  seriennummern?: string[]
}

let zaehler = 0
export const leereZeile = (): Zeile =>
  ({ schluessel: `z${++zaehler}`, bezeichnung: '', zusatz: '', menge: '1', einheit: '', preis: '', rabatt: '', mwstSatz: 'normal' })

/** „1.234,50", „1234,5", „1234.5" → Zahl; alles andere → null (parseFloat nähme auch „12abc") */
export function leseZahl(text: string): number | null {
  const t = text.replace(/[\s€]/g, '')
  const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
  return /^-?\d+(\.\d+)?$|^-?\.\d+$/.test(n) ? Number(n) : null
}

/** Fertige Position oder der Grund, warum sie es noch nicht ist */
export function zeileZuPosition(z: Zeile, netto: boolean): AngebotPosition | string {
  if (!z.bezeichnung.trim()) return 'Bezeichnung fehlt'
  const menge = leseZahl(z.menge)
  if (menge === null || menge <= 0) return 'Menge ungültig'
  const euro = leseZahl(z.preis)
  if (euro === null) return 'Preis fehlt oder ist ungültig'
  const rabatt = z.rabatt.trim() ? leseZahl(z.rabatt) : 0
  if (rabatt === null || rabatt < 0 || rabatt > 100) return 'Rabatt: 0 bis 100 %'
  const cent = Math.round(euro * 100)
  return {
    bezeichnung: z.bezeichnung.trim(), menge, mwstSatz: z.mwstSatz,
    einzelpreisBreutto: netto ? bruttoAusNetto(cent, z.mwstSatz) : cent,
    ...(netto ? { einzelpreisNettoCent: cent } : {}),
    ...(rabatt ? { rabattProzent: rabatt } : {}),
    ...(z.einheit.trim() ? { einheit: z.einheit.trim() } : {}),
    ...(z.zusatz.trim()  ? { zusatz: z.zusatz.trim() }   : {}),
    ...(z.artikelId      ? { artikelId: z.artikelId }     : {}),
    ...(z.artikelnummer  ? { artikelnummer: z.artikelnummer } : {}),
    ...(z.auftragPos !== undefined ? { auftragPos: z.auftragPos } : {}),
  }
}

export function positionZuZeile(p: AngebotPosition): Zeile {
  return {
    ...leereZeile(),
    ...(p.artikelId     ? { artikelId: p.artikelId }         : {}),
    ...(p.artikelnummer ? { artikelnummer: p.artikelnummer } : {}),
    bezeichnung: p.bezeichnung, zusatz: p.zusatz ?? '', menge: formatMenge(p.menge), einheit: p.einheit ?? '',
    preis: (einzelpreis(p) / 100).toFixed(2).replace('.', ','), rabatt: p.rabattProzent ? formatMenge(p.rabattProzent) : '', mwstSatz: p.mwstSatz,
    ...(p.auftragPos !== undefined ? { auftragPos: p.auftragPos } : {}),
    seriennummern: p.seriennummern ?? [],
  }
}

/** Positionen, deren Artikel Seriennummern führt; `mengen` überschreibt die Menge je Position (Teillieferung) */
export function serialPositionen(positionen: AngebotPosition[], artikel: Artikel[], mengen?: number[]): SerialPos[] {
  const mitSerien = new Set(artikel.filter(a => a.seriennummernAktiv).map(a => a.id))
  return positionen
    .map((p, i) => ({ positionIndex: i, bezeichnung: p.bezeichnung, menge: mengen?.[i] ?? p.menge, artikelId: p.artikelId ?? '' }))
    .filter(p => p.menge > 0 && mitSerien.has(p.artikelId))
}
