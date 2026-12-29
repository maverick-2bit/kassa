/**
 * Artikel-Service: CRUD-Operationen für den Artikelstamm.
 * Soft-Delete via aktiv=false (Artikel werden nie wirklich gelöscht,
 * damit historische Belege weiterhin sinnvoll bleiben).
 */

import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import { eanSchluessel, type Artikel, type ArtikelInput, type ArtikelUpdate } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { artikel, lagerbuchungen, lieferanten } from '../db/schema.js'
import { wienJetzt } from './auto-abschluss.service.js'
import {
  berechneVerfuegbareMenge,
  ladeRezepteAngereichert,
  schreibeRezept,
  type BestandteilAngereichert,
  type DbOrTx,
} from './bestandteil.service.js'

/** Fachfehler (4xx) des Artikelstamms — der globale Fehler-Handler antwortet mit { fehler }. */
export class ArtikelError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

/**
 * Der Lieferant muss zum Mandanten des Artikels gehören. Eine fremde oder unbekannte ID
 * ergibt 400 mit lesbarer Meldung statt eines Fremdschlüssel-Fehlers (500) — und nie eine
 * Verknüpfung über Mandantengrenzen.
 *
 * Deaktivierte Lieferanten bleiben zulässig: Das Formular schickt die bestehende Verknüpfung
 * bei jedem Speichern mit, und ein später deaktivierter Lieferant darf das Bearbeiten des
 * Artikels nicht blockieren.
 */
async function pruefeLieferant(db: DbOrTx, mandantId: string, lieferantId: string): Promise<void> {
  const [l] = await db
    .select({ id: lieferanten.id })
    .from(lieferanten)
    .where(and(eq(lieferanten.id, lieferantId), eq(lieferanten.mandantId, mandantId)))
    .limit(1)
  if (!l) throw new ArtikelError(400, 'Lieferant nicht gefunden')
}

/**
 * GTIN-14-Vergleichsschlüssel der EAN in SQL — exakt der Ausdruck des eindeutigen Index
 * artikel_mandant_ean_idx (Migration 0085), damit Abfragen ihn nutzen. Gegenstück: eanSchluessel().
 */
export const eanSchluesselSql = sql`lpad(${artikel.ean}, greatest(length(${artikel.ean}), 14), '0')`

const istEanKollision = (err: unknown): boolean => {
  // postgres-js: constraint_name; drizzle verpackt den Treiberfehler je nach Version in `cause`
  type PgFehler = { code?: string; constraint_name?: string }
  const e = err as PgFehler & { cause?: PgFehler }
  const pg = e?.code === '23505' ? e : e?.cause?.code === '23505' ? e.cause : undefined
  return pg?.constraint_name === 'artikel_mandant_ean_idx'
}

/**
 * Die EAN darf im Mandanten nur einmal vorkommen (auch nicht bei deaktivierten Artikeln — ein Scan
 * muss eindeutig sein und ein reaktivierter Artikel darf keine Dublette erzeugen). 409 nennt den
 * Artikel, der sie schon trägt. Der eindeutige Index fängt gleichzeitige Speicherungen zusätzlich ab.
 */
async function pruefeEanFrei(db: DbOrTx, mandantId: string, ean: string, eigeneId?: string): Promise<void> {
  const [treffer] = await db
    .select({ id: artikel.id, bezeichnung: artikel.bezeichnung, aktiv: artikel.aktiv })
    .from(artikel)
    .where(and(
      eq(artikel.mandantId, mandantId),
      sql`${eanSchluesselSql} = ${eanSchluessel(ean)}`,
      eigeneId ? ne(artikel.id, eigeneId) : undefined,
    ))
    .limit(1)
  if (treffer) {
    throw new ArtikelError(409, `EAN ${ean} gehört schon zum Artikel „${treffer.bezeichnung}"${treffer.aktiv ? '' : ' (deaktiviert)'}`)
  }
}

/** Unique-Verletzung des EAN-Index (gleichzeitiges Speichern) → dieselbe lesbare 409 wie pruefeEanFrei. */
async function mitEanPruefung<T>(ean: string | null | undefined, schreiben: () => Promise<T>): Promise<T> {
  try {
    return await schreiben()
  } catch (err) {
    if (istEanKollision(err)) throw new ArtikelError(409, `EAN ${ean ?? ''} gehört schon zu einem anderen Artikel`)
    throw err
  }
}

/**
 * Generiert die nächste freie Artikelnummer für einen Mandanten.
 * Format: fortlaufende Ganzzahl, 4-stellig mit führenden Nullen (z.B. "0001").
 * Beachtet auch nicht-numerische artikelnummern (werden ignoriert).
 */
export async function generiereArtikelNummer(db: DbOrTx, mandantId: string): Promise<string> {
  const result = await db.execute(sql`
    SELECT COALESCE(MAX(
      CASE WHEN artikelnummer ~ '^[0-9]+$' THEN artikelnummer::integer ELSE 0 END
    ), 0) + 1 AS naechste
    FROM artikel
    WHERE mandant_id = ${mandantId}
  `)
  const naechste = Number((result[0] as { naechste: unknown })?.naechste ?? 1)
  return String(naechste).padStart(4, '0')
}

function toDto(
  row: typeof artikel.$inferSelect,
  bestandteile: BestandteilAngereichert[] = [],
): Artikel {
  return {
    id:                   row.id,
    mandantId:            row.mandantId,
    bezeichnung:          row.bezeichnung,
    preisBruttoCent:      row.preisBruttoCent,
    mwstSatz:             row.mwstSatz as Artikel['mwstSatz'],
    artikelnummer:        row.artikelnummer,
    allergene:            row.allergene,
    station:              row.station as Artikel['station'],
    farbe:                row.farbe as Artikel['farbe'],
    kategorieId:          row.kategorieId,
    rasterPosition:       row.rasterPosition,
    aktiv:                row.aktiv,
    lagerstandAktiv:      row.lagerstandAktiv,
    lagerstandMenge:      row.lagerstandMenge,
    mindestbestand:       row.mindestbestand,
    stornoLagerRueck:     row.stornoLagerRueck,
    seriennummernAktiv:   row.seriennummernAktiv,
    istFavorit:           row.istFavorit,
    reihenfolge:          row.reihenfolge,
    favoritenReihenfolge: row.favoritenReihenfolge,
    bonierdruckerId:      row.bonierdruckerId,
    bonierBeiDirektverkauf: row.bonierBeiDirektverkauf,
    istBestandteil:       row.istBestandteil,
    bestandteile:         bestandteile.map(b => ({
      bestandteilArtikelId: b.bestandteilArtikelId,
      bezeichnung:          b.bezeichnung,
      menge:                b.menge,
    })),
    verfuegbareMenge:     berechneVerfuegbareMenge(bestandteile),
    lieferantId:          row.lieferantId,
    ean:                  row.ean,
    einkaufspreisCent:    row.einkaufspreisCent,
    lieferantenArtikelnummer: row.lieferantenArtikelnummer,
    hersteller:           row.hersteller,
    herstellerArtikelnummer: row.herstellerArtikelnummer,
    terminalSichtbar:     row.terminalSichtbar,
    optionenAbfrage:      row.optionenAbfrage,
    ...(row.bild != null  && { bild: row.bild }),
    createdAt:            row.createdAt.toISOString(),
    updatedAt:            row.updatedAt.toISOString(),
  }
}

/** Lädt einen einzelnen Artikel als DTO inkl. Rezept + abgeleiteter Verfügbarkeit. */
async function ladeArtikelDto(db: Db, row: typeof artikel.$inferSelect): Promise<Artikel> {
  const rezepte = await ladeRezepteAngereichert(db, row.mandantId, [row.id])
  return toDto(row, rezepte.get(row.id) ?? [])
}

export async function erstelleArtikel(db: Db, input: ArtikelInput): Promise<Artikel> {
  if (input.lieferantId) await pruefeLieferant(db, input.mandantId, input.lieferantId)
  if (input.ean) await pruefeEanFrei(db, input.mandantId, input.ean)
  // Artikelnummer außerhalb der Tx generieren (unverändertes Verhalten).
  const artikelnummer = await generiereArtikelNummer(db, input.mandantId)
  const created = await mitEanPruefung(input.ean, () => db.transaction(async (tx) => {
    const [row] = await tx.insert(artikel).values({
      mandantId:       input.mandantId,
      bezeichnung:     input.bezeichnung,
      preisBruttoCent: input.preisBruttoCent,
      mwstSatz:        input.mwstSatz,
      artikelnummer,
      allergene:       input.allergene ?? null,
      station:         input.station ?? null,
      farbe:           input.farbe ?? null,
      kategorieId:     input.kategorieId ?? null,
      rasterPosition:  input.rasterPosition ?? null,
      lagerstandAktiv: input.lagerstandAktiv ?? false,
      lagerstandMenge: input.lagerstandAktiv ? (input.lagerstandMenge ?? null) : null,
      mindestbestand:  input.mindestbestand ?? null,
      stornoLagerRueck: input.stornoLagerRueck ?? null,
      lieferantId:     input.lieferantId ?? null,
      ean:             input.ean ?? null,
      einkaufspreisCent: input.einkaufspreisCent ?? null,
      lieferantenArtikelnummer: input.lieferantenArtikelnummer ?? null,
      hersteller:      input.hersteller ?? null,
      herstellerArtikelnummer: input.herstellerArtikelnummer ?? null,
      seriennummernAktiv: input.seriennummernAktiv ?? false,
      istFavorit:      input.istFavorit ?? false,
      bonierdruckerId: input.bonierdruckerId ?? null,
      bonierBeiDirektverkauf: input.bonierBeiDirektverkauf ?? false,
      istBestandteil:  input.istBestandteil ?? false,
      terminalSichtbar: input.terminalSichtbar ?? null,
      optionenAbfrage:  input.optionenAbfrage ?? null,
      ...(input.bild != null && { bild: input.bild }),
    }).returning()
    if (!row) throw new Error('Artikel konnte nicht angelegt werden')
    if (input.bestandteile.length > 0) {
      await schreibeRezept(tx, row.id, input.mandantId, input.bestandteile)
    }
    return row
  }))
  return ladeArtikelDto(db, created)
}

export async function listeArtikel(
  db: Db,
  mandantId: string,
  opts: { nurAktive?: boolean } = {},
): Promise<Artikel[]> {
  const conditions = opts.nurAktive
    ? and(eq(artikel.mandantId, mandantId), eq(artikel.aktiv, true))
    : eq(artikel.mandantId, mandantId)

  const rows = await db
    .select()
    .from(artikel)
    .where(conditions)
    .orderBy(asc(artikel.bezeichnung))

  // Rezepte gebündelt nachladen (ein Join) → verfuegbareMenge + bestandteile je Artikel.
  const rezepte = await ladeRezepteAngereichert(db, mandantId, rows.map(r => r.id))
  return rows.map(r => toDto(r, rezepte.get(r.id) ?? []))
}

/**
 * Aktualisiert einen Artikel — nur die mitgeschickten Felder:
 *  - fehlt ein Feld (undefined), bleibt es unverändert;
 *  - null leert ein nullbares Feld (Farbe → „Automatisch", Lieferant lösen, Mindestbestand, Station …);
 *  - `bestandteile` ersetzt das Rezept vollständig ([] leert es); fehlt es, bleibt das Rezept;
 *  - der Lieferant muss zum Mandanten des Artikels gehören (sonst ArtikelError 400).
 * Alles in EINER Transaktion: scheitert das Rezept, bleibt auch der Rest des Artikels unverändert.
 */
export async function aktualisiereArtikel(
  db: Db,
  id: string,
  update: ArtikelUpdate,
  benutzer = '',
): Promise<Artikel | null> {
  const values: Partial<typeof artikel.$inferInsert> = { updatedAt: new Date() }
  if (update.bezeichnung     !== undefined) values.bezeichnung     = update.bezeichnung
  if (update.preisBruttoCent !== undefined) values.preisBruttoCent = update.preisBruttoCent
  if (update.mwstSatz        !== undefined) values.mwstSatz        = update.mwstSatz
  // artikelnummer ist schreibgeschützt (immer auto-generiert)
  if (update.allergene       !== undefined) values.allergene       = update.allergene
  if (update.station         !== undefined) values.station         = update.station
  if (update.farbe           !== undefined) values.farbe           = update.farbe
  if (update.kategorieId     !== undefined) values.kategorieId     = update.kategorieId
  if (update.rasterPosition  !== undefined) values.rasterPosition  = update.rasterPosition
  if (update.aktiv           !== undefined) values.aktiv           = update.aktiv
  if (update.lagerstandAktiv      !== undefined) values.lagerstandAktiv      = update.lagerstandAktiv
  if (update.seriennummernAktiv   !== undefined) values.seriennummernAktiv   = update.seriennummernAktiv
  if (update.lagerstandMenge      !== undefined) values.lagerstandMenge      = update.lagerstandMenge
  if (update.mindestbestand       !== undefined) values.mindestbestand       = update.mindestbestand
  if (update.stornoLagerRueck     !== undefined) values.stornoLagerRueck     = update.stornoLagerRueck
  if (update.istFavorit           !== undefined) values.istFavorit           = update.istFavorit
  if (update.reihenfolge          !== undefined) values.reihenfolge          = update.reihenfolge
  if (update.favoritenReihenfolge !== undefined) values.favoritenReihenfolge = update.favoritenReihenfolge
  if (update.bonierdruckerId      !== undefined) values.bonierdruckerId      = update.bonierdruckerId
  if (update.bonierBeiDirektverkauf !== undefined) values.bonierBeiDirektverkauf = update.bonierBeiDirektverkauf
  if (update.istBestandteil       !== undefined) values.istBestandteil       = update.istBestandteil
  if (update.lieferantId          !== undefined) values.lieferantId          = update.lieferantId
  if (update.ean                  !== undefined) values.ean                  = update.ean
  if (update.einkaufspreisCent    !== undefined) values.einkaufspreisCent    = update.einkaufspreisCent
  if (update.lieferantenArtikelnummer !== undefined) values.lieferantenArtikelnummer = update.lieferantenArtikelnummer
  if (update.hersteller           !== undefined) values.hersteller           = update.hersteller
  if (update.herstellerArtikelnummer !== undefined) values.herstellerArtikelnummer = update.herstellerArtikelnummer
  if (update.terminalSichtbar     !== undefined) values.terminalSichtbar     = update.terminalSichtbar
  if (update.optionenAbfrage      !== undefined) values.optionenAbfrage      = update.optionenAbfrage
  if (update.bild                 !== undefined) values.bild                 = update.bild ?? null

  const updated = await mitEanPruefung(update.ean, () => db.transaction(async (tx) => {
    // Lieferant und EAN: geprüft VOR dem Schreiben gegen den Mandanten dieses Artikels (null = lösen/leeren)
    if (typeof update.lieferantId === 'string' || typeof update.ean === 'string') {
      const [a] = await tx.select({ mandantId: artikel.mandantId }).from(artikel).where(eq(artikel.id, id)).limit(1)
      if (a && typeof update.lieferantId === 'string') await pruefeLieferant(tx, a.mandantId, update.lieferantId)
      if (a && typeof update.ean === 'string') await pruefeEanFrei(tx, a.mandantId, update.ean, id)
    }
    const [vorher] = values.lagerstandMenge === undefined ? [] : await tx
      .select({ aktiv: artikel.lagerstandAktiv, menge: artikel.lagerstandMenge }).from(artikel).where(eq(artikel.id, id)).for('update').limit(1)
    const [row] = await tx
      .update(artikel)
      .set(values)
      .where(eq(artikel.id, id))
      .returning()
    if (!row) return null
    // Bestand am Artikel von Hand geändert: als Korrektur festhalten
    const differenz = (row.lagerstandMenge ?? 0) - (vorher?.menge ?? 0)
    if (vorher && row.lagerstandAktiv && differenz !== 0) {
      await tx.insert(lagerbuchungen).values({
        mandantId: row.mandantId, artikelId: row.id, bezeichnung: row.bezeichnung.slice(0, 200), art: 'korrektur',
        datum: wienJetzt(new Date()).datum, menge: differenz, bestandNachher: row.lagerstandMenge ?? 0,
        einkaufspreisCent: row.einkaufspreisCent, mwstSatz: row.mwstSatz, grund: 'Bestand am Artikel geändert', benutzer: benutzer.slice(0, 120),
      })
    }
    // Rezept nur ersetzen, wenn explizit mitgeschickt (undefined = unverändert lassen).
    if (update.bestandteile !== undefined) {
      await schreibeRezept(tx, row.id, row.mandantId, update.bestandteile)
    }
    return row
  }))

  return updated ? ladeArtikelDto(db, updated) : null
}

export async function deaktiviereArtikel(db: Db, id: string): Promise<Artikel | null> {
  return aktualisiereArtikel(db, id, { aktiv: false })
}
