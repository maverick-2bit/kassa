/** Auswertungen zu Wareneingängen (offene Eingangsrechnungen, je Lieferant) und Lagerbuchungen (Aufstellung je Art) */

import type { Lagerbuchung, LagerbuchungArt, Wareneingang } from '@kassa/shared'
import { centZuEuro, formatDatumDe, LAGERBUCHUNG_ART_LABELS, MWST_LABELS } from '@kassa/shared'
import type { Druckliste } from './tabellendruck'

export type EingangStatus = 'storniert' | 'bezahlt' | 'ohne-rechnung' | 'ueberfaellig' | 'offen'

export const EINGANG_STATUS_LABELS: Record<EingangStatus, string> = {
  storniert: 'Storniert', bezahlt: 'Bezahlt', 'ohne-rechnung': 'Rechnung fehlt', ueberfaellig: 'Überfällig', offen: 'Offen',
}

export function eingangStatus(w: Wareneingang, heute: string): EingangStatus {
  if (w.storniertAm) return 'storniert'
  if (w.bezahltAm) return 'bezahlt'
  if (!w.rechnungsnummer && w.rechnungsbetragCent === null) return 'ohne-rechnung'
  return w.faelligAm && w.faelligAm < heute ? 'ueberfaellig' : 'offen'
}

/** Eingangsrechnungen, die noch zu bezahlen sind; die mit dem frühesten Zahlungsziel zuerst, ohne Ziel am Schluss */
export function offeneEingangsrechnungen(liste: Wareneingang[], heute: string): Wareneingang[] {
  const ziel = (w: Wareneingang) => w.faelligAm ?? '9999'
  return liste
    .filter(w => ['offen', 'ueberfaellig'].includes(eingangStatus(w, heute)))
    .sort((a, b) => ziel(a).localeCompare(ziel(b)) || (a.rechnungsdatum ?? a.datum).localeCompare(b.rechnungsdatum ?? b.datum))
}

export const summeBetrag = (liste: Wareneingang[]) => liste.reduce((s, w) => s + (w.rechnungsbetragCent ?? 0), 0)

export interface LieferantenZeile {
  lieferantId:   string
  name:          string
  anzahl:        number
  warenwertCent: number
  rechnungCent:  number
  /** Stand heute, unabhängig vom Zeitraum */
  offenCent:     number
  ueberfaelligCent: number
}

export function lieferantenAuswertung(liste: Wareneingang[], von: string, bis: string, heute: string): LieferantenZeile[] {
  const je = new Map<string, LieferantenZeile>()
  for (const w of liste) {
    if (w.storniertAm) continue
    const z = je.get(w.lieferantId) ?? { lieferantId: w.lieferantId, name: w.lieferantName, anzahl: 0, warenwertCent: 0, rechnungCent: 0, offenCent: 0, ueberfaelligCent: 0 }
    je.set(w.lieferantId, z)
    if ((!von || w.datum >= von) && (!bis || w.datum <= bis)) {
      z.anzahl++
      z.warenwertCent += w.warenwertCent
      z.rechnungCent  += w.rechnungsbetragCent ?? 0
    }
    const status = eingangStatus(w, heute)
    if (status === 'offen' || status === 'ueberfaellig') z.offenCent += w.rechnungsbetragCent ?? 0
    if (status === 'ueberfaellig') z.ueberfaelligCent += w.rechnungsbetragCent ?? 0
  }
  return [...je.values()].filter(z => z.anzahl > 0 || z.offenCent !== 0)
    .sort((a, b) => b.warenwertCent - a.warenwertCent || a.name.localeCompare(b.name))
}

const euro  = (cent: number | null) => cent === null ? '–' : centZuEuro(cent)
const datum = (d: string | null) => d ? formatDatumDe(d) : '–'

export function offeneListe(liste: Wareneingang[], firma: string, heute: string): Druckliste {
  const offen = offeneEingangsrechnungen(liste, heute)
  const spaet = offen.filter(w => eingangStatus(w, heute) === 'ueberfaellig')
  const ohne  = offen.filter(w => w.rechnungsbetragCent === null).length
  return {
    titel:  'Offene Eingangsrechnungen',
    zusatz: `${firma} · Stand ${formatDatumDe(heute)} · ${offen.length} offen`,
    kopf:   ['Lieferant', 'Rechnung', 'Datum', 'Zahlbar bis', 'Wareneingang', '>Betrag brutto'],
    zeilen: offen.map(w => [w.lieferantName, w.rechnungsnummer ?? '–', datum(w.rechnungsdatum), datum(w.faelligAm), w.nummer, euro(w.rechnungsbetragCent)]),
    summen: [['Summe offen', euro(summeBetrag(offen))], ...(spaet.length ? [[`davon überfällig (${spaet.length})`, euro(summeBetrag(spaet))] as [string, string]] : [])],
    ...(ohne ? { hinweis: `${ohne} Rechnung${ohne === 1 ? '' : 'en'} ohne erfassten Betrag, in der Summe nicht enthalten.` } : {}),
  }
}

export function lieferantenListe(zeilen: LieferantenZeile[], firma: string, zeitraum: string): Druckliste {
  return {
    titel:  'Einkauf je Lieferant',
    zusatz: `${firma} · ${zeitraum}`,
    kopf:   ['Lieferant', '>Eingänge', '>Warenwert netto', '>Rechnungen brutto', '>Offen (heute)'],
    zeilen: zeilen.map(z => [z.name, String(z.anzahl), euro(z.warenwertCent), euro(z.rechnungCent), euro(z.offenCent)]),
    summen: [
      ['Warenwert netto gesamt', euro(zeilen.reduce((s, z) => s + z.warenwertCent, 0))],
      ['Rechnungen brutto gesamt', euro(zeilen.reduce((s, z) => s + z.rechnungCent, 0))],
      ['Offen gesamt', euro(zeilen.reduce((s, z) => s + z.offenCent, 0))],
    ],
  }
}

// ---------------------------------------------------------------------------
// Lagerbuchungen
// ---------------------------------------------------------------------------

export interface ArtSumme { art: LagerbuchungArt; menge: number; wertCent: number; ohnePreis: number }

/** Summen je Art ohne stornierte Buchungen, in der festen Reihenfolge der Arten */
export function summenJeArt(buchungen: Lagerbuchung[]): ArtSumme[] {
  return (Object.keys(LAGERBUCHUNG_ART_LABELS) as LagerbuchungArt[]).flatMap(art => {
    const b = buchungen.filter(x => x.art === art && !x.storniertAm)
    return b.length === 0 ? [] : [{
      art, menge: b.reduce((s, x) => s + x.menge, 0), wertCent: b.reduce((s, x) => s + (x.wertCent ?? 0), 0),
      ohnePreis: b.filter(x => x.wertCent === null).length,
    }]
  })
}

const KOPF = ['Datum', 'Art', 'Artikel', '>Menge', '>EK netto', 'USt-Satz', 'Grund', '>Wert netto']

/** Aufstellung für die Buchhaltung: nach Art gruppiert, älteste zuerst, ohne stornierte Buchungen */
export function aufstellungZeilen(buchungen: Lagerbuchung[]): string[][] {
  const folge = Object.keys(LAGERBUCHUNG_ART_LABELS)
  return buchungen.filter(b => !b.storniertAm)
    .sort((a, b) => folge.indexOf(a.art) - folge.indexOf(b.art) || a.datum.localeCompare(b.datum) || a.createdAt.localeCompare(b.createdAt))
    .map(b => [
      formatDatumDe(b.datum), LAGERBUCHUNG_ART_LABELS[b.art], b.bezeichnung, String(b.menge), euro(b.einkaufspreisCent), MWST_LABELS[b.mwstSatz],
      [b.grund, b.seriennummern.length ? `SN ${b.seriennummern.join(', ')}` : ''].filter(Boolean).join(' · '), euro(b.wertCent),
    ])
}

export function aufstellung(buchungen: Lagerbuchung[], firma: string, zeitraum: string): Druckliste {
  const summen = summenJeArt(buchungen)
  const ohne   = summen.reduce((s, x) => s + x.ohnePreis, 0)
  return {
    titel: 'Lagerbuchungen mit Einkaufswerten', zusatz: `${firma} · ${zeitraum}`, kopf: KOPF, zeilen: aufstellungZeilen(buchungen),
    summen: summen.map(s => [`${LAGERBUCHUNG_ART_LABELS[s.art]} (${s.menge} Stk.)`, euro(s.wertCent)]),
    hinweis: `Bewertet zum Einkaufspreis netto am Tag der Buchung.${ohne ? ` ${ohne} Buchung${ohne === 1 ? '' : 'en'} ohne Einkaufspreis, in den Summen nicht enthalten.` : ''}`,
  }
}

export const aufstellungCsv = (buchungen: Lagerbuchung[]): string[][] => [KOPF.map(k => k.replace(/^>/, '')), ...aufstellungZeilen(buchungen)]
