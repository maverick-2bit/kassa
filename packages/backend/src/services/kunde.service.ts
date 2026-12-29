import { and, desc, eq, ilike, ne, or, sql } from 'drizzle-orm'
import type { KundeBelegVorschau, KundeInput, KundeSnapshot, KundeUpdate } from '@kassa/shared'
import { kundeBezeichnung } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { belege, kassen, kunden, mandanten, preislisten } from '../db/schema.js'

export class KundeError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

// ---------------------------------------------------------------------------
// DTO-Mapping
// ---------------------------------------------------------------------------

type KundeRow = typeof kunden.$inferSelect

function toDto(row: KundeRow) {
  return {
    id:          row.id,
    nummer:      row.nummer,
    bezeichnung: kundeBezeichnung(row),
    firma:       row.firma    ?? undefined,
    vorname:     row.vorname  ?? undefined,
    nachname:    row.nachname ?? undefined,
    email:       row.email    ?? undefined,
    telefon:     row.telefon  ?? undefined,
    strasse:     row.strasse  ?? undefined,
    plz:         row.plz      ?? undefined,
    ort:         row.ort      ?? undefined,
    land:        row.land,
    uid:         row.uid      ?? undefined,
    aktiv:       row.aktiv,
    kreditAktiv: row.kreditAktiv,
    rechnungPerMail: row.rechnungPerMail,
    notizen:     row.notizen ?? null,
    preislisteId: row.preislisteId ?? null,
    zahlungszielTage: row.zahlungszielTage ?? null,
    rechnungshinweis: row.rechnungshinweis ?? null,
    createdAt:   row.createdAt.toISOString(),
    updatedAt:   row.updatedAt.toISOString(),
  }
}

export function toSnapshot(row: KundeRow): KundeSnapshot {
  return {
    id:          row.id,
    nummer:      row.nummer,
    bezeichnung: kundeBezeichnung(row),
    firma:       row.firma    ?? undefined,
    vorname:     row.vorname  ?? undefined,
    nachname:    row.nachname ?? undefined,
    email:       row.email    ?? undefined,
    telefon:     row.telefon  ?? undefined,
    strasse:     row.strasse  ?? undefined,
    plz:         row.plz      ?? undefined,
    ort:         row.ort      ?? undefined,
    land:        row.land,
    uid:         row.uid      ?? undefined,
    kreditAktiv: row.kreditAktiv,
  }
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listeKunden(
  db:        Db,
  mandantId: string,
  opts: { suche?: string; nurAktive?: boolean; limit?: number } = {},
) {
  const { suche, nurAktive = true, limit = 50 } = opts

  const conditions = [eq(kunden.mandantId, mandantId)]
  if (nurAktive) conditions.push(eq(kunden.aktiv, true))
  if (suche?.trim()) {
    const term = `%${suche.trim()}%`
    conditions.push(
      or(
        ilike(kunden.firma,    term),
        ilike(kunden.vorname,  term),
        ilike(kunden.nachname, term),
        ilike(kunden.email,    term),
        ilike(kunden.telefon,  term),
        // Kundennummer als String-Suche
        sql`${kunden.nummer}::text ILIKE ${term}`,
      )!,
    )
  }

  const rows = await db
    .select()
    .from(kunden)
    .where(and(...conditions))
    .orderBy(desc(kunden.updatedAt))
    .limit(limit)

  return rows.map(toDto)
}

export async function holeKunde(db: Db, id: string, mandantId: string) {
  const [row] = await db
    .select()
    .from(kunden)
    .where(and(eq(kunden.id, id), eq(kunden.mandantId, mandantId)))
    .limit(1)
  if (!row) throw new KundeError(404, 'Kunde nicht gefunden')
  return toDto(row)
}

/** Die Preisliste muss zum Mandanten gehören (und aktiv sein) — vor dem Schreiben prüfen. */
async function pruefePreisliste(db: Db, mandantId: string, preislisteId: string): Promise<void> {
  const [p] = await db.select({ aktiv: preislisten.aktiv }).from(preislisten)
    .where(and(eq(preislisten.id, preislisteId), eq(preislisten.mandantId, mandantId))).limit(1)
  if (!p) throw new KundeError(404, 'Preisliste nicht gefunden')
  if (!p.aktiv) throw new KundeError(409, 'Die Preisliste ist deaktiviert')
}

/** Nächste freie Kundennummer: ab der zuletzt vergebenen (oder in den Einstellungen gewählten), vergebene übersprungen */
export async function naechsteKundennummer(db: Pick<Db, 'select'>, mandantId: string): Promise<number> {
  const [m] = await db.select({ ab: mandanten.kundennummerNaechste }).from(mandanten).where(eq(mandanten.id, mandantId)).limit(1)
  const [h] = m?.ab ? [{ ab: m.ab }]
    : await db.select({ ab: sql<number>`COALESCE(MAX(${kunden.nummer}), 0) + 1` }).from(kunden).where(eq(kunden.mandantId, mandantId))
  const ab = Number(h?.ab ?? 1)
  // Frei ist entweder der Startwert selbst oder die erste Lücke nach einer vergebenen Nummer
  const belegt = await db.select({ frei: sql<number>`${kunden.nummer} + 1` }).from(kunden)
    .where(and(eq(kunden.mandantId, mandantId), sql`${kunden.nummer} >= ${ab}`,
      sql`EXISTS (SELECT 1 FROM kunden s WHERE s.mandant_id = ${mandantId} AND s.nummer = ${ab})`,
      sql`NOT EXISTS (SELECT 1 FROM kunden n WHERE n.mandant_id = ${mandantId} AND n.nummer = ${kunden.nummer} + 1)`))
    .orderBy(kunden.nummer).limit(1)
  return Number(belegt[0]?.frei ?? ab)
}

/** Schützt Nummernvergabe und Zählerstand; NO KEY UPDATE lässt Buchungen (Fremdschlüssel auf den Mandanten) weiterlaufen */
const sperreNummern = (tx: Pick<Db, 'select'>, mandantId: string) =>
  tx.select({ id: mandanten.id }).from(mandanten).where(eq(mandanten.id, mandantId)).for('no key update')

async function pruefeNummerFrei(tx: Pick<Db, 'select'>, mandantId: string, nummer: number, ausserId?: string): Promise<void> {
  const [k] = await tx.select({ firma: kunden.firma, vorname: kunden.vorname, nachname: kunden.nachname, aktiv: kunden.aktiv }).from(kunden)
    .where(and(eq(kunden.mandantId, mandantId), eq(kunden.nummer, nummer), ...(ausserId ? [ne(kunden.id, ausserId)] : []))).limit(1)
  if (k) throw new KundeError(409, `Die Kundennummer ${nummer} hat schon ${kundeBezeichnung(k)}${k.aktiv ? '' : ' (inaktiv)'}`)
}

const merkeNummer = (tx: Pick<Db, 'update'>, mandantId: string, nummer: number) =>
  tx.update(mandanten).set({ kundennummerNaechste: nummer + 1 }).where(eq(mandanten.id, mandantId))

export async function erstelleKunde(db: Db, mandantId: string, input: KundeInput) {
  if (input.preislisteId) await pruefePreisliste(db, mandantId, input.preislisteId)
  const row = await db.transaction(async (tx) => {
    await sperreNummern(tx, mandantId)
    if (input.nummer) await pruefeNummerFrei(tx, mandantId, input.nummer)
    const nummer = input.nummer ?? await naechsteKundennummer(tx, mandantId)
    if (!(input.nummer && input.zaehlungBehalten)) await merkeNummer(tx, mandantId, nummer)

    const [neu] = await tx.insert(kunden).values({
      mandantId,
      nummer,
      firma:    input.firma    || null,
      vorname:  input.vorname  || null,
      nachname: input.nachname || null,
      email:    input.email    || null,
      telefon:  input.telefon  || null,
      strasse:  input.strasse  || null,
      plz:      input.plz      || null,
      ort:      input.ort      || null,
      land:        input.land ?? 'AT',
      uid:         input.uid      || null,
      kreditAktiv: input.kreditAktiv ?? false,
      rechnungPerMail: input.rechnungPerMail ?? false,
      notizen:     input.notizen   || null,
      preislisteId: input.preislisteId ?? null,
      zahlungszielTage: input.zahlungszielTage ?? null,
      rechnungshinweis: input.rechnungshinweis || null,
    }).returning()
    return neu
  })

  if (!row) throw new KundeError(500, 'Kunde konnte nicht angelegt werden')
  return toDto(row)
}

export async function aktualisiereKunde(
  db:        Db,
  id:        string,
  mandantId: string,
  input:     KundeUpdate,
) {
  const existing = await holeKunde(db, id, mandantId)
  if (!existing.aktiv && input.aktiv !== true) {
    throw new KundeError(409, 'Inaktiver Kunde — erst reaktivieren')
  }
  const neueMail = input.email !== undefined ? input.email : existing.email
  const perMail  = input.rechnungPerMail ?? existing.rechnungPerMail
  if (perMail && !neueMail) {
    throw new KundeError(400, 'Für den Rechnungsversand per E-Mail ist eine E-Mail-Adresse nötig')
  }

  if (typeof input.preislisteId === 'string') await pruefePreisliste(db, mandantId, input.preislisteId)

  const row = await db.transaction(async (tx) => {
    if (input.nummer !== undefined && input.nummer !== existing.nummer) {
      await sperreNummern(tx, mandantId)
      await pruefeNummerFrei(tx, mandantId, input.nummer, id)
      await merkeNummer(tx, mandantId, input.nummer)
    }
    const [neu] = await tx
      .update(kunden)
      .set({
        ...(input.nummer   !== undefined && { nummer:   input.nummer }),
        ...(input.firma    !== undefined && { firma:    input.firma    || null }),
        ...(input.vorname  !== undefined && { vorname:  input.vorname  || null }),
        ...(input.nachname !== undefined && { nachname: input.nachname || null }),
        ...(input.email    !== undefined && { email:    input.email    || null }),
        ...(input.telefon  !== undefined && { telefon:  input.telefon  || null }),
        ...(input.strasse  !== undefined && { strasse:  input.strasse  || null }),
        ...(input.plz      !== undefined && { plz:      input.plz      || null }),
        ...(input.ort      !== undefined && { ort:      input.ort      || null }),
        ...(input.land     !== undefined && { land:     input.land }),
        ...(input.uid        !== undefined && { uid:        input.uid      || null }),
        ...(input.aktiv      !== undefined && { aktiv:      input.aktiv }),
        ...(input.kreditAktiv !== undefined && { kreditAktiv: input.kreditAktiv }),
        ...(input.rechnungPerMail !== undefined && { rechnungPerMail: input.rechnungPerMail }),
        ...(input.notizen     !== undefined && { notizen:    input.notizen || null }),
        ...(input.preislisteId !== undefined && { preislisteId: input.preislisteId }),
        ...(input.zahlungszielTage !== undefined && { zahlungszielTage: input.zahlungszielTage }),
        ...(input.rechnungshinweis !== undefined && { rechnungshinweis: input.rechnungshinweis || null }),
        updatedAt: new Date(),
      })
      .where(and(eq(kunden.id, id), eq(kunden.mandantId, mandantId)))
      .returning()
    return neu
  })

  if (!row) throw new KundeError(404, 'Kunde nicht gefunden')
  return toDto(row)
}

export async function listeBelegeVonKunde(
  db:        Db,
  kundeId:   string,
  mandantId: string,
  limit      = 100,
): Promise<KundeBelegVorschau[]> {
  const rows = await db
    .select({
      id:               belege.id,
      belegNummer:      belege.belegNummer,
      belegDatum:       belege.belegDatum,
      belegTyp:         belege.belegTyp,
      betragNormal:     belege.betragNormalCent,
      betragErm1:       belege.betragErmaessigt1Cent,
      betragErm2:       belege.betragErmaessigt2Cent,
      betragErm3:       belege.betragErmaessigt3Cent,
      betragNull:       belege.betragNullCent,
      betragBes:        belege.betragBesondersCent,
      summeBarCent:     belege.summeBarCent,
      summeKarteCent:   belege.summeKarteCent,
    })
    .from(belege)
    .innerJoin(kassen, eq(belege.kasseId, kassen.id))
    .where(and(eq(belege.kundeId, kundeId), eq(kassen.mandantId, mandantId)))
    .orderBy(desc(belege.belegDatum))
    .limit(limit)

  return rows.map(r => ({
    id:               r.id,
    belegNummer:      r.belegNummer,
    belegDatum:       r.belegDatum.toISOString(),
    belegTyp:         r.belegTyp,
    gesamtbetragCent: r.betragNormal + r.betragErm1 + r.betragErm2 + r.betragErm3 + r.betragNull + r.betragBes,
    summeBarCent:     r.summeBarCent,
    summeKarteCent:   r.summeKarteCent,
  }))
}

export async function ladeKundeSnapshot(
  db:        Db,
  kundeId:   string,
  mandantId: string,
): Promise<KundeSnapshot> {
  const [row] = await db
    .select()
    .from(kunden)
    .where(and(eq(kunden.id, kundeId), eq(kunden.mandantId, mandantId)))
    .limit(1)
  if (!row) throw new KundeError(404, `Kunde ${kundeId} nicht gefunden`)
  return toSnapshot(row)
}
