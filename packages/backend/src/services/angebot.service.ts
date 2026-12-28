import { and, desc, eq, getTableColumns, ne } from 'drizzle-orm'
import { belegsumme, formatBelegnummer } from '@kassa/shared'
import type {
  AngebotInput,
  AngebotResponse,
  AngebotStatus,
  AngebotUpdate,
  KundeSnapshot,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { angebote, kassen, kundenauftraege, lieferscheine } from '../db/schema.js'
import { bereitePositionenVor, ladeBelegvorgaben, naechsteBelegnummer } from './auftragsbeleg.service.js'
import type { DbOrTx } from './bestandteil.service.js'
import { erstelleKunde, ladeKundeSnapshot } from './kunde.service.js'

export class AngebotError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

// ---------------------------------------------------------------------------
// DTO-Mapping
// ---------------------------------------------------------------------------

type AngebotRow = typeof angebote.$inferSelect

function toDto(row: AngebotRow & { auftragId?: string | null; auftragNummer?: number | null }): AngebotResponse {
  return {
    id:               row.id,
    nummer:           row.nummer,
    datum:            row.datum.toISOString(),
    status:           row.status as AngebotStatus,
    positionen:       row.positionen as AngebotResponse['positionen'],
    gesamtbetragCent: row.gesamtbetragCent,
    ...(row.gueltigBis   && { gueltigBis: row.gueltigBis }),
    ...(row.notiz        && { notiz:      row.notiz }),
    ...(row.kundeSnapshot != null ? { kunde: row.kundeSnapshot as KundeSnapshot } : {}),
    ...(row.auftragId && row.auftragNummer != null ? { auftrag: { id: row.auftragId, nummer: row.auftragNummer } } : {}),
    createdAt:        row.createdAt.toISOString(),
  }
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

/** Angebot samt dem Auftrag, der daraus entstanden ist (höchstens einer ist nicht storniert) */
function mitAuftrag(db: DbOrTx) {
  return db
    .select({ ...getTableColumns(angebote), auftragId: kundenauftraege.id, auftragNummer: kundenauftraege.nummer })
    .from(angebote)
    .leftJoin(kundenauftraege, and(eq(kundenauftraege.angebotId, angebote.id), ne(kundenauftraege.status, 'storniert')))
}

export async function listeAngebote(
  db:        Db,
  mandantId: string,
  opts: { status?: AngebotStatus; limit?: number } = {},
): Promise<AngebotResponse[]> {
  const conditions = [eq(angebote.mandantId, mandantId)]
  if (opts.status) conditions.push(eq(angebote.status, opts.status))

  const rows = await mitAuftrag(db)
    .where(and(...conditions))
    .orderBy(desc(angebote.createdAt))
    .limit(opts.limit ?? 100)

  return rows.map(toDto)
}

export async function holeAngebot(
  db:        DbOrTx,
  id:        string,
  mandantId: string,
): Promise<AngebotResponse> {
  const [row] = await mitAuftrag(db)
    .where(and(eq(angebote.id, id), eq(angebote.mandantId, mandantId)))
    .limit(1)
  if (!row) throw new AngebotError(404, 'Angebot nicht gefunden')
  return toDto(row)
}

export async function erstelleAngebot(
  db:        Db,
  mandantId: string,
  input:     AngebotInput,
): Promise<AngebotResponse> {
  // Kasse validieren
  const [kasse] = await db.select({ id: kassen.id })
    .from(kassen)
    .where(and(eq(kassen.id, input.kasseId), eq(kassen.mandantId, mandantId)))
    .limit(1)
  if (!kasse) throw new AngebotError(404, 'Kasse nicht gefunden')

  const { netto, format } = await ladeBelegvorgaben(db, mandantId)
  const nummer            = await naechsteBelegnummer(db, mandantId, 'angebot', format)
  const positionen        = await bereitePositionenVor(db, mandantId, input.positionen, netto)
  const gesamtbetragCent  = belegsumme(positionen)

  // Kunde auflösen
  let kundeId:       string | undefined
  let kundeSnapshot: KundeSnapshot | undefined

  if (input.neuerKunde) {
    const neuer = await erstelleKunde(db, mandantId, input.neuerKunde)
    kundeId       = neuer.id
    kundeSnapshot = {
      id: neuer.id, nummer: neuer.nummer, bezeichnung: neuer.bezeichnung,
      firma: neuer.firma, vorname: neuer.vorname, nachname: neuer.nachname,
      email: neuer.email, telefon: neuer.telefon,
      strasse: neuer.strasse, plz: neuer.plz, ort: neuer.ort,
      land: neuer.land, uid: neuer.uid,
    }
  } else if (input.kundeId) {
    kundeSnapshot = await ladeKundeSnapshot(db, input.kundeId, mandantId)
    kundeId = input.kundeId
  }

  const [row] = await db.insert(angebote).values({
    mandantId,
    kasseId:          input.kasseId,
    nummer,
    gueltigBis:       input.gueltigBis ?? null,
    notiz:            input.notiz      ?? null,
    positionen,
    gesamtbetragCent,
    ...(kundeId       && { kundeId }),
    ...(kundeSnapshot && { kundeSnapshot }),
  }).returning()

  if (!row) throw new AngebotError(500, 'Angebot konnte nicht erstellt werden')
  return toDto(row)
}

/**
 * Status, Gültigkeit und Bemerkung gehen immer; Kunde und Positionen nur, solange aus dem Angebot weder ein Auftrag
 * noch ein Lieferschein entstanden ist — sonst passten die Belege nicht mehr zusammen.
 */
export async function aktualisiereAngebot(
  db:        Db,
  id:        string,
  mandantId: string,
  input:     AngebotUpdate,
): Promise<AngebotResponse> {
  return db.transaction(async (tx) => {
    // Sperren: Während der Änderung darf daraus kein Auftrag oder Lieferschein mit altem Inhalt entstehen
    const [da] = await tx.select({ id: angebote.id }).from(angebote)
      .where(and(eq(angebote.id, id), eq(angebote.mandantId, mandantId))).for('update').limit(1)
    if (!da) throw new AngebotError(404, 'Angebot nicht gefunden')

    if (input.positionen || input.kundeId) {
      const { auftrag } = await holeAngebot(tx, id, mandantId)
      if (auftrag) {
        throw new AngebotError(409, `Aus diesem Angebot ist Auftrag ${formatBelegnummer('auftrag', auftrag.nummer)} geworden. Bitte den Auftrag ändern`)
      }
      const [ls] = await tx.select({ nummer: lieferscheine.nummer }).from(lieferscheine)
        .where(and(eq(lieferscheine.angebotId, id), ne(lieferscheine.status, 'storniert'))).limit(1)
      if (ls) {
        throw new AngebotError(409, `Zu diesem Angebot gibt es schon Lieferschein ${formatBelegnummer('lieferschein', ls.nummer)}. Positionen und Kunde lassen sich nicht mehr ändern`)
      }
    }
    const positionen = input.positionen
      ? await bereitePositionenVor(tx, mandantId, input.positionen, (await ladeBelegvorgaben(tx, mandantId)).netto)
      : undefined
    let kunde: KundeSnapshot | undefined
    if (input.kundeId) {
      try { kunde = await ladeKundeSnapshot(tx as unknown as Db, input.kundeId, mandantId) }
      catch { throw new AngebotError(404, 'Kunde nicht gefunden') }
    }

    await tx.update(angebote).set({
      ...(positionen && { positionen, gesamtbetragCent: belegsumme(positionen) }),
      ...(kunde      && { kundeId: input.kundeId!, kundeSnapshot: kunde }),
      ...(input.status     !== undefined && { status:     input.status }),
      ...(input.gueltigBis !== undefined && { gueltigBis: input.gueltigBis }),
      ...(input.notiz      !== undefined && { notiz:      input.notiz || null }),
      updatedAt: new Date(),
    }).where(eq(angebote.id, id))
    return holeAngebot(tx, id, mandantId)
  })
}
