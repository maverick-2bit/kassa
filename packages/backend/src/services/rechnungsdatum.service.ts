/**
 * Rechnungsdatum abweichend vom heutigen Tag: prüfen, was daran auffällt. Nichts davon verbietet das Buchen — der
 * Benutzer liest die Warnungen und bestätigt. Gebucht wird mit Kalendertagen (Wien), denn nur der Tag steht auf dem Papier.
 */

import { and, asc, between, eq, gt, lt, or, sql } from 'drizzle-orm'
import { formatBelegnummer, formatDatumDe, JAHRESNUMMER_AB, jahresnummernBereich, type Mahnung } from '@kassa/shared'
import { offenePosten, sammelrechnungen } from '../db/schema.js'
import { wienJetzt } from './auto-abschluss.service.js'
import type { DbOrTx } from './bestandteil.service.js'

export class RechnungsdatumWarnung extends Error {
  constructor(public readonly warnungen: string[]) { super(warnungen.join('\n')) }
}

/** Zeitpunkt zum Kalendertag: heute die aktuelle Uhrzeit, sonst Mittag in Wien */
export const zeitpunktZuTag = (tag: string, jetzt = new Date()): Date =>
  tag === wienJetzt(jetzt).datum ? jetzt : new Date(`${tag}T11:00:00Z`)

const MONATE = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const monat  = (tag: string) => `${MONATE[Number(tag.slice(5, 7)) - 1]} ${tag.slice(0, 4)}`
const monatsNr = (tag: string) => Number(tag.slice(0, 4)) * 12 + Number(tag.slice(5, 7))

const HOECHSTENS = 3

/** Rechnungen desselben Nummernkreises, deren Datum nicht zur Reihenfolge der Nummern passt — in beide Richtungen */
async function reihenfolge(db: DbOrTx, mandantId: string, nummer: number, tag: string): Promise<string[]> {
  const jahr    = Math.floor(nummer / jahresnummernBereich(1).von)
  const bereich = nummer >= JAHRESNUMMER_AB ? jahresnummernBereich(jahr) : { von: 0, bis: JAHRESNUMMER_AB - 1 }
  const sein    = sql<string>`to_char(${sammelrechnungen.datum} AT TIME ZONE 'Europe/Vienna', 'YYYY-MM-DD')`
  const zeilen  = await db.select({ nummer: sammelrechnungen.nummer, tag: sein }).from(sammelrechnungen)
    .where(and(
      eq(sammelrechnungen.mandantId, mandantId), between(sammelrechnungen.nummer, bereich.von, bereich.bis),
      or(and(lt(sammelrechnungen.nummer, nummer), sql`${sein} > ${tag}`), and(gt(sammelrechnungen.nummer, nummer), sql`${sein} < ${tag}`)),
    ))
    .orderBy(asc(sql`abs(${sammelrechnungen.nummer} - ${nummer})`))
  const text = (z: typeof zeilen, einleitung: string) => z.length === 0 ? [] : [
    `${einleitung}: ${z.slice(0, HOECHSTENS).map(r => `${formatBelegnummer('rechnung', r.nummer)} vom ${formatDatumDe(r.tag)}`).join(', ')}${
      z.length > HOECHSTENS ? ` und ${z.length - HOECHSTENS} weitere` : ''}.`,
  ]
  return [
    ...text(zeilen.filter(z => z.nummer < nummer), 'Reihenfolge: Eine frühere Nummer hat schon ein späteres Datum'),
    ...text(zeilen.filter(z => z.nummer > nummer), 'Reihenfolge: Eine spätere Nummer hat ein früheres Datum'),
  ]
}

export async function pruefeRechnungsdatum(
  db: DbOrTx, mandantId: string, nummer: number, tag: string,
  /** Bestehende Rechnung, deren Datum geändert wird */
  bisher?: typeof sammelrechnungen.$inferSelect,
): Promise<string[]> {
  const heute     = wienJetzt(new Date()).datum
  const warnungen = await reihenfolge(db, mandantId, nummer, tag)

  if (nummer >= JAHRESNUMMER_AB) {
    const jahr = Math.floor(nummer / jahresnummernBereich(1).von)
    if (String(jahr) !== tag.slice(0, 4)) warnungen.push(`Die Nummer ${formatBelegnummer('rechnung', nummer)} gehört zum Jahr ${jahr}, das Datum zum Jahr ${tag.slice(0, 4)}.`)
  }
  if (tag > heute) warnungen.push('Das Datum liegt in der Zukunft.')

  if (!bisher) {
    if (monatsNr(tag) < monatsNr(heute) - 1) warnungen.push(`Die Rechnung zählt zum Umsatz von ${monat(tag)}. Ist dieser Monat schon gemeldet oder exportiert, stimmt er dann nicht mehr.`)
    return warnungen
  }

  const alt = wienJetzt(bisher.datum).datum
  if (monat(alt) !== monat(tag)) warnungen.push(`Der Umsatz wandert von ${monat(alt)} nach ${monat(tag)}. Ist einer der Monate schon gemeldet oder exportiert, stimmt er dann nicht mehr.`)
  if (bisher.emailVersandtAm) warnungen.push(`Die Rechnung ging am ${formatDatumDe(wienJetzt(bisher.emailVersandtAm).datum)} per Mail an ${bisher.emailEmpfaenger ?? 'den Kunden'}. Dort steht noch das alte Datum.`)
  if (bisher.buchhaltungGedrucktAm) warnungen.push('Die Rechnung ist für die Buchhaltung schon ausgedruckt, mit dem alten Datum.')
  const [op] = await db.select({ mahnungen: offenePosten.mahnungen }).from(offenePosten).where(eq(offenePosten.sammelrechnungId, bisher.id)).limit(1)
  if (((op?.mahnungen ?? []) as Mahnung[]).length > 0) warnungen.push('Die Rechnung wurde schon gemahnt. Mit dem Datum verschiebt sich auch die Fälligkeit.')
  return warnungen
}
