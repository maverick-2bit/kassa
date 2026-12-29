/**
 * Lagerbuchungen — jede Bestandsänderung außerhalb des Verkaufs mit Art, Tag, Benutzer und Einkaufswert.
 *
 * Der Einkaufspreis wird beim Buchen festgehalten, die Aufstellung für die Buchhaltung ändert sich also nicht, wenn der
 * Artikel später teurer eingekauft wird. Der Bestand darf unter 0 gehen: Dann fehlt ein Wareneingang, und sobald er
 * nachgebucht ist, stimmt der Bestand wieder.
 */

import { and, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm'
import type {
  Lagerbuchung, LagerbuchungArt, LagerAbgangInput, LagerAnfangsbestandErgebnis, LagerAnfangsbestandInput, LagerKorrekturInput, MwStSatz,
} from '@kassa/shared'
import { LAGERBUCHUNG_ART_LABELS } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { artikel, lagerbuchungen, seriennummern } from '../db/schema.js'
import type { DbOrTx } from './bestandteil.service.js'

export class LagerError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

/**
 * Bestand nach einem Verkauf: nie unter 0, außer er ist schon negativ (Wareneingang fehlt noch) — dann bleibt er stehen,
 * statt auf 0 zu springen.
 */
export const bestandNachVerkauf = (menge: number) =>
  sql`GREATEST(LEAST(COALESCE(${artikel.lagerstandMenge}, 0), 0), COALESCE(${artikel.lagerstandMenge}, 0) - ${menge})`

/** Dasselbe für einen schon gelesenen Bestand; negatives `menge` bucht zurück */
export const restNachVerkauf = (bestand: number, menge: number) => Math.max(Math.min(bestand, 0), bestand - menge)

type Zeile = typeof lagerbuchungen.$inferSelect

function toDto(r: Zeile): Lagerbuchung {
  return {
    id: r.id, artikelId: r.artikelId, bezeichnung: r.bezeichnung, art: r.art as LagerbuchungArt, datum: r.datum,
    menge: r.menge, bestandNachher: r.bestandNachher, einkaufspreisCent: r.einkaufspreisCent,
    wertCent: r.einkaufspreisCent === null ? null : r.menge * r.einkaufspreisCent,
    mwstSatz: r.mwstSatz as MwStSatz, grund: r.grund, seriennummern: r.seriennummern as string[], benutzer: r.benutzer,
    storniertAm: r.storniertAm?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
  }
}

export interface Buchung {
  artikelId: string
  art:       LagerbuchungArt
  datum:     string
  benutzer:  string
  /** Entweder Zu-/Abgang … */
  delta?:    number
  /** … oder neuer Bestand (nur Artikel mit Lagerführung) */
  absolut?:  number
  grund?:    string | undefined
  einkaufspreisCent?: number | undefined
  seriennummern?:     string[]
  wareneingangId?:    string
  inventurId?:        string
  /** Lagerführung einschalten, falls der Artikel noch keine hat */
  lagerFuehren?:      boolean
}

/**
 * Bucht und schreibt die Zeile. `null`: nichts zu tun — der neue Bestand entspricht dem alten, oder der Artikel führt
 * keinen Lagerstand und sollte auf einen Wert gesetzt werden.
 */
export async function bucheLager(tx: DbOrTx, mandantId: string, b: Buchung): Promise<Zeile | null> {
  const [a] = await tx.select().from(artikel)
    .where(and(eq(artikel.id, b.artikelId), eq(artikel.mandantId, mandantId))).for('update').limit(1)
  if (!a) throw new LagerError(404, 'Artikel nicht gefunden')

  const gefuehrt = a.lagerstandAktiv || !!b.lagerFuehren
  if (b.absolut !== undefined && !gefuehrt) return null
  const vorher = a.lagerstandMenge ?? 0
  const delta  = b.absolut !== undefined ? b.absolut - vorher : b.delta ?? 0
  if (gefuehrt) {
    await tx.update(artikel)
      .set({ lagerstandAktiv: true, lagerstandMenge: vorher + delta, updatedAt: new Date() })
      .where(eq(artikel.id, a.id))
  }
  // Ein Anfangsbestand von 0 bleibt als Buchung sichtbar: Der Artikel gilt damit als übernommen
  if (delta === 0 && b.art !== 'anfangsbestand') return null

  const [zeile] = await tx.insert(lagerbuchungen).values({
    mandantId, artikelId: a.id, bezeichnung: a.bezeichnung.slice(0, 200), art: b.art, datum: b.datum, menge: delta,
    bestandNachher: gefuehrt ? vorher + delta : null,
    einkaufspreisCent: b.einkaufspreisCent ?? a.einkaufspreisCent, mwstSatz: a.mwstSatz,
    grund: b.grund || null, seriennummern: b.seriennummern ?? [], benutzer: b.benutzer.slice(0, 120),
    wareneingangId: b.wareneingangId ?? null, inventurId: b.inventurId ?? null,
  }).returning()
  return zeile!
}

/** Schwund, Bruch oder Eigenverbrauch */
export async function bucheAbgang(db: Db, mandantId: string, benutzer: string, input: LagerAbgangInput): Promise<Lagerbuchung> {
  const serien = [...new Set(input.seriennummern ?? [])]
  return db.transaction(async (tx) => {
    const zeile = (await bucheLager(tx, mandantId, {
      artikelId: input.artikelId, art: input.art, datum: input.datum, benutzer, delta: -input.menge, grund: input.grund,
      einkaufspreisCent: input.einkaufspreisCent, seriennummern: serien,
    }))!
    if (serien.length > 0) {
      const weg = await tx.update(seriennummern)
        .set({ status: 'ausgebucht', lagerbuchungId: zeile.id })
        .where(and(
          eq(seriennummern.mandantId, mandantId), eq(seriennummern.artikelId, input.artikelId),
          inArray(seriennummern.seriennummer, serien), eq(seriennummern.status, 'verfuegbar'),
        )).returning({ id: seriennummern.id })
      if (weg.length !== serien.length) throw new LagerError(409, 'Eine gewählte Seriennummer ist nicht mehr auf Lager')
    }
    return toDto(zeile)
  })
}

/** Einzelinventur: Bestand auf die gezählte Menge setzen */
export async function korrigiereBestand(db: Db, mandantId: string, benutzer: string, input: LagerKorrekturInput): Promise<Lagerbuchung> {
  return db.transaction(async (tx) => {
    const zeile = await bucheLager(tx, mandantId, {
      artikelId: input.artikelId, art: 'korrektur', datum: input.datum, benutzer, absolut: input.neuerBestand,
      grund: input.grund, lagerFuehren: true,
    })
    if (!zeile) throw new LagerError(409, `Der Bestand ist schon ${input.neuerBestand}, es gibt nichts zu korrigieren`)
    return toDto(zeile)
  })
}

/**
 * Anfangsbestand aus der bisherigen Warenwirtschaft. Artikel, für die es schon eine Lagerbuchung gibt, bleiben
 * unberührt — dieselbe Datei lässt sich also gefahrlos ein zweites Mal übernehmen.
 */
export async function uebernehmeAnfangsbestand(
  db: Db, mandantId: string, benutzer: string, input: LagerAnfangsbestandInput,
): Promise<LagerAnfangsbestandErgebnis> {
  return db.transaction(async (tx) => {
    const ids = [...new Set(input.positionen.map(p => p.artikelId))]
    if (ids.length !== input.positionen.length) throw new LagerError(400, 'Ein Artikel kommt mehrfach vor')
    const gebucht = new Set((await tx.selectDistinct({ id: lagerbuchungen.artikelId }).from(lagerbuchungen)
      .where(and(eq(lagerbuchungen.mandantId, mandantId), inArray(lagerbuchungen.artikelId, ids), isNull(lagerbuchungen.storniertAm))))
      .map(r => r.id))
    let uebernommen = 0
    for (const p of input.positionen) {
      if (gebucht.has(p.artikelId)) continue
      await bucheLager(tx, mandantId, {
        artikelId: p.artikelId, art: 'anfangsbestand', datum: input.datum, benutzer, absolut: p.menge,
        einkaufspreisCent: p.einkaufspreisCent, lagerFuehren: true,
      })
      if (p.einkaufspreisCent !== undefined) {
        await tx.update(artikel).set({ einkaufspreisCent: p.einkaufspreisCent })
          .where(and(eq(artikel.id, p.artikelId), eq(artikel.mandantId, mandantId)))
      }
      uebernommen++
    }
    return { uebernommen, uebersprungen: input.positionen.length - uebernommen }
  })
}

export async function listeLagerbuchungen(
  db: Db, mandantId: string, filter: { von?: string | undefined; bis?: string | undefined; artikelId?: string | undefined },
): Promise<Lagerbuchung[]> {
  const rows = await db.select().from(lagerbuchungen).where(and(
    eq(lagerbuchungen.mandantId, mandantId),
    filter.von ? gte(lagerbuchungen.datum, filter.von) : undefined,
    filter.bis ? lte(lagerbuchungen.datum, filter.bis) : undefined,
    filter.artikelId ? eq(lagerbuchungen.artikelId, filter.artikelId) : undefined,
  )).orderBy(desc(lagerbuchungen.datum), desc(lagerbuchungen.createdAt))
  return rows.map(toDto)
}

/** Nimmt eine von Hand erfasste Buchung zurück: Bestand und Seriennummern sind wieder wie vorher, die Zeile bleibt sichtbar. */
export async function storniereLagerbuchung(db: Db, mandantId: string, id: string): Promise<Lagerbuchung> {
  return db.transaction(async (tx) => {
    const [z] = await tx.select().from(lagerbuchungen)
      .where(and(eq(lagerbuchungen.id, id), eq(lagerbuchungen.mandantId, mandantId))).for('update').limit(1)
    if (!z) throw new LagerError(404, 'Lagerbuchung nicht gefunden')
    if (z.storniertAm) throw new LagerError(409, 'Diese Buchung ist schon storniert')
    if (z.wareneingangId) throw new LagerError(409, 'Bitte den Wareneingang stornieren')
    if (!['schwund', 'bruch', 'eigenverbrauch', 'korrektur'].includes(z.art)) {
      throw new LagerError(409, `${LAGERBUCHUNG_ART_LABELS[z.art as LagerbuchungArt]} lässt sich nicht stornieren. Bitte den Bestand korrigieren`)
    }
    if (z.artikelId && z.bestandNachher !== null) await aendereBestand(tx, mandantId, z.artikelId, -z.menge)
    await tx.update(seriennummern).set({ status: 'verfuegbar', lagerbuchungId: null })
      .where(and(eq(seriennummern.mandantId, mandantId), eq(seriennummern.lagerbuchungId, id)))
    const [neu] = await tx.update(lagerbuchungen).set({ storniertAm: new Date() }).where(eq(lagerbuchungen.id, id)).returning()
    return toDto(neu!)
  })
}

/** Bestand ohne eigene Buchungszeile ändern (Storno einer Buchung) */
export async function aendereBestand(tx: DbOrTx, mandantId: string, artikelId: string, delta: number): Promise<void> {
  await tx.update(artikel)
    .set({ lagerstandMenge: sql`COALESCE(${artikel.lagerstandMenge}, 0) + ${delta}`, updatedAt: new Date() })
    .where(and(eq(artikel.id, artikelId), eq(artikel.mandantId, mandantId), eq(artikel.lagerstandAktiv, true)))
}
