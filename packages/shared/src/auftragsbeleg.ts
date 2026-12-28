/**
 * Rechenregeln und Nummern der Auftragsbelege (Angebot, Auftrag, Lieferschein, Rechnung).
 *
 * Eine Position rechnet entweder brutto (`einzelpreisBreutto`) oder netto (`einzelpreisNettoCent` gesetzt). Bildschirm,
 * Papier, Mail, Bon, offene Posten und Buchhaltung nehmen alle diese Funktionen — sonst weichen sie um Cent ab.
 */

import type { AngebotPosition } from './schemas/angebot.js'
import { MWST_PROZENT_SATZ } from './schemas/artikel.js'

type Preisposition = Pick<AngebotPosition, 'einzelpreisBreutto' | 'einzelpreisNettoCent' | 'rabattProzent' | 'menge'>

/** Kaufmännisch runden, für Gutschriften spiegelbildlich; der Zusatz fängt 0,1-Fehler der Gleitkommazahlen ab. */
export function runde(wert: number): number {
  const n = Math.floor(Math.abs(wert) + 0.5 + 1e-7)
  return wert < 0 && n !== 0 ? -n : n
}

/** Einzelpreis in der Preisbasis der Position (netto oder brutto), ohne Rabatt */
export function einzelpreis(p: Preisposition): number {
  return p.einzelpreisNettoCent ?? p.einzelpreisBreutto
}

/** Zeilenbetrag nach Rabatt, in der Preisbasis der Position */
export function einzelbetrag(p: Preisposition): number {
  return runde(einzelpreis(p) * p.menge * (100 - (p.rabattProzent ?? 0)) / 100)
}

export function istNettobeleg(positionen: Preisposition[]): boolean {
  return positionen.length > 0 && positionen.every(p => p.einzelpreisNettoCent !== undefined)
}

const satz = (mwstSatz: string) => (MWST_PROZENT_SATZ as Record<string, number>)[mwstSatz] ?? 0

export function bruttoAusNetto(nettoCent: number, mwstSatz: string): number {
  return runde(nettoCent * (100 + satz(mwstSatz)) / 100)
}

export function nettoAusBrutto(bruttoCent: number, mwstSatz: string): number {
  return runde(bruttoCent * 100 / (100 + satz(mwstSatz)))
}

/** Bringt eine Position auf die Preisbasis des Betriebs. */
export function mitPreisbasis<T extends AngebotPosition>(p: T, netto: boolean): T {
  if (!netto) {
    const { einzelpreisNettoCent: _weg, ...rest } = p
    return rest as T
  }
  const nettoCent = p.einzelpreisNettoCent ?? nettoAusBrutto(p.einzelpreisBreutto, p.mwstSatz)
  return { ...p, einzelpreisNettoCent: nettoCent, einzelpreisBreutto: bruttoAusNetto(nettoCent, p.mwstSatz) }
}

/** Bruttosumme eines Belegs: Nettopositionen je Steuersatz summiert und erst dann versteuert */
export function belegsumme(positionen: AngebotPosition[]): number {
  const nettoJeSatz = new Map<string, number>()
  let brutto = 0
  for (const p of positionen) {
    if (p.einzelpreisNettoCent === undefined) brutto += einzelbetrag(p)
    else nettoJeSatz.set(p.mwstSatz, (nettoJeSatz.get(p.mwstSatz) ?? 0) + einzelbetrag(p))
  }
  for (const [s, netto] of nettoJeSatz) brutto += netto + runde(netto * satz(s) / 100)
  return brutto
}

/** Menge für Anzeige und Druck: 2 → „2", 1.5 → „1,5" */
export function formatMenge(menge: number): string {
  return String(Math.round(menge * 1000) / 1000).replace('.', ',')
}

/** Text unter der Bezeichnung: Rabatt in %, mit Komma */
export function formatRabatt(prozent: number): string {
  return `${formatMenge(prozent)} %`
}

// ---------------------------------------------------------------------------
// Belegnummern
// ---------------------------------------------------------------------------

export type AuftragsbelegArt = 'angebot' | 'auftrag' | 'lieferschein' | 'rechnung' | 'storno'
/** laufend: SR-0001 fortlaufend · jahr: R2027001, jedes Jahr neu ab 1 */
export type BelegnummernFormat = 'laufend' | 'jahr'

const KUERZEL: Record<AuftragsbelegArt, { laufend: string; jahr: string }> = {
  angebot:      { laufend: 'A',  jahr: 'A' },
  auftrag:      { laufend: 'AB', jahr: 'AB' },
  lieferschein: { laufend: 'L',  jahr: 'L' },
  rechnung:     { laufend: 'SR', jahr: 'R' },
  storno:       { laufend: 'ST', jahr: 'ST' },
}

/** Jahresnummern stehen als Jahr × 100000 + laufende Nummer in der Datenbank — so bleibt die Spalte eine Zahl. */
const JAHR_FAKTOR = 100_000
export const JAHRESNUMMER_AB = 1900 * JAHR_FAKTOR

export function jahresnummernBereich(jahr: number): { von: number; bis: number } {
  return { von: jahr * JAHR_FAKTOR, bis: jahr * JAHR_FAKTOR + JAHR_FAKTOR - 1 }
}

/** Die Nummer verrät ihr Format selbst; alte Belege behalten ihr Aussehen, wenn der Betrieb umstellt. */
export function formatBelegnummer(art: AuftragsbelegArt, nummer: number): string {
  if (nummer >= JAHRESNUMMER_AB) {
    return `${KUERZEL[art].jahr}${Math.floor(nummer / JAHR_FAKTOR)}${String(nummer % JAHR_FAKTOR).padStart(3, '0')}`
  }
  return `${KUERZEL[art].laufend}-${String(nummer).padStart(4, '0')}`
}
