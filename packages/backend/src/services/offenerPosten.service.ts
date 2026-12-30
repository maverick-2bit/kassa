import { and, desc, eq, getTableColumns, inArray, ne, sql } from 'drizzle-orm'
import type {
  KundeSnapshot,
  Mahnung,
  MahnungInput,
  OffenerPostenInput,
  OffenerPostenResponse,
  OffenerPostenStatus,
  OffenerPostenZahlung,
  Zahlungseingang,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { belege, kunden, mandanten, offenePosten, sammelrechnungen } from '../db/schema.js'
import { wienJetzt } from './auto-abschluss.service.js'

type DbOrTx = Db | Parameters<Parameters<Db['transaction']>[0]>[0]

export class OffenerPostenError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

// ---------------------------------------------------------------------------
// DTO-Mapping
// ---------------------------------------------------------------------------

type OpRow = typeof offenePosten.$inferSelect & {
  belegNummer: number | null
  sammelrechnungNummer: number | null
  rechnungDatum:    Date | null
  zahlungszielTage: number | null
}

/** Rechnungsdatum (Wien) + Zahlungsziel */
function faelligAm(row: OpRow): string | null {
  if (!row.rechnungDatum || row.zahlungszielTage === null) return null
  const tag = Date.parse(`${wienJetzt(row.rechnungDatum).datum}T00:00:00Z`)
  return new Date(tag + row.zahlungszielTage * 86_400_000).toISOString().slice(0, 10)
}

function toDto(row: OpRow): OffenerPostenResponse {
  const restCent = Math.max(0, row.betragCent - row.bezahltCent)
  const faellig  = faelligAm(row)
  return {
    id:          row.id,
    nummer:      row.nummer,
    datum:       row.datum.toISOString(),
    status:      row.status as OffenerPostenStatus,
    kundeId:     row.kundeId,
    ...(row.kundeSnapshot != null ? { kunde: row.kundeSnapshot as KundeSnapshot } : {}),
    ...(row.belegId     ? { belegId: row.belegId }           : {}),
    ...(row.belegNummer ? { belegNummer: row.belegNummer }   : {}),
    ...(row.sammelrechnungNummer != null ? { sammelrechnungNummer: row.sammelrechnungNummer } : {}),
    ...(row.sammelrechnungId ? { sammelrechnungId: row.sammelrechnungId } : {}),
    ...(faellig ? { faelligAm: faellig } : {}),
    zahlungen:   (row.zahlungen as Zahlungseingang[] | null) ?? [],
    mahnungen:   (row.mahnungen as Mahnung[] | null) ?? [],
    betragCent:  row.betragCent,
    bezahltCent: row.bezahltCent,
    restCent,
    ...(row.notiz ? { notiz: row.notiz } : {}),
    createdAt:   row.createdAt.toISOString(),
    updatedAt:   row.updatedAt.toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Abfragen
// ---------------------------------------------------------------------------

const opSpalten = {
  ...getTableColumns(offenePosten),
  belegNummer:          belege.belegNummer,
  sammelrechnungNummer: sammelrechnungen.nummer,
  rechnungDatum:        sammelrechnungen.datum,
  zahlungszielTage:     sql<number | null>`COALESCE(${sammelrechnungen.zahlungszielTage}, ${mandanten.rechnungZahlungszielTage})`,
}

async function listeQuery(
  db:        Db,
  mandantId: string,
  opts: { kundeId?: string; status?: OffenerPostenStatus | 'unbezahlt'; limit?: number } = {},
): Promise<OpRow[]> {
  const conditions = [eq(offenePosten.mandantId, mandantId)]
  if (opts.kundeId) conditions.push(eq(offenePosten.kundeId, opts.kundeId))
  if (opts.status === 'unbezahlt') conditions.push(ne(offenePosten.status, 'bezahlt'))
  else if (opts.status)            conditions.push(eq(offenePosten.status, opts.status))

  const rows = await db
    .select(opSpalten)
    .from(offenePosten)
    .innerJoin(mandanten, eq(offenePosten.mandantId, mandanten.id))
    .leftJoin(belege, eq(offenePosten.belegId, belege.id))
    .leftJoin(sammelrechnungen, eq(offenePosten.sammelrechnungId, sammelrechnungen.id))
    .where(and(...conditions))
    .orderBy(desc(offenePosten.datum))
    .limit(opts.limit ?? 500)

  return rows
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listeOffenePosten(
  db:        Db,
  mandantId: string,
  opts: { kundeId?: string; status?: OffenerPostenStatus | 'unbezahlt'; limit?: number } = {},
): Promise<OffenerPostenResponse[]> {
  const rows = await listeQuery(db, mandantId, opts)
  return rows.map(toDto)
}

export async function holeOffenerPosten(
  db:        DbOrTx,
  id:        string,
  mandantId: string,
): Promise<OffenerPostenResponse> {
  const rows = await db
    .select(opSpalten)
    .from(offenePosten)
    .innerJoin(mandanten, eq(offenePosten.mandantId, mandanten.id))
    .leftJoin(belege, eq(offenePosten.belegId, belege.id))
    .leftJoin(sammelrechnungen, eq(offenePosten.sammelrechnungId, sammelrechnungen.id))
    .where(and(eq(offenePosten.id, id), eq(offenePosten.mandantId, mandantId)))
    .limit(1)

  if (!rows[0]) throw new OffenerPostenError(404, 'Offener Posten nicht gefunden')
  return toDto(rows[0])
}

export async function erstelleOffenerPosten(
  db:        DbOrTx,
  mandantId: string,
  input:     OffenerPostenInput,
  /** Rechnung, zu der der Posten gehört — er entfällt mit ihrem Storno */
  sammelrechnungId?: string,
): Promise<OffenerPostenResponse> {
  // Kunden-Snapshot aufbauen
  const [kunde] = await db
    .select()
    .from(kunden)
    .where(and(eq(kunden.id, input.kundeId), eq(kunden.mandantId, mandantId)))
    .limit(1)

  if (!kunde) throw new OffenerPostenError(404, 'Kunde nicht gefunden')

  const bezeichnung = [kunde.firma, kunde.vorname, kunde.nachname].filter(Boolean).join(' ').trim()
  const kundeSnapshot: KundeSnapshot = {
    id:          kunde.id,
    nummer:      kunde.nummer,
    bezeichnung: bezeichnung || `Kunde ${kunde.nummer}`,
    ...(kunde.firma    && { firma:    kunde.firma    }),
    ...(kunde.vorname  && { vorname:  kunde.vorname  }),
    ...(kunde.nachname && { nachname: kunde.nachname }),
    ...(kunde.email    && { email:    kunde.email    }),
    ...(kunde.telefon  && { telefon:  kunde.telefon  }),
    ...(kunde.strasse  && { strasse:  kunde.strasse  }),
    ...(kunde.plz      && { plz:      kunde.plz      }),
    ...(kunde.ort      && { ort:      kunde.ort      }),
    land: kunde.land,
    ...(kunde.uid      && { uid:      kunde.uid      }),
  }

  // Nächste Nummer
  const numRows = await db
    .select({ n: sql<number>`COALESCE(MAX(${offenePosten.nummer}), 0) + 1` })
    .from(offenePosten)
    .where(eq(offenePosten.mandantId, mandantId))
  const nummer = numRows[0]?.n ?? 1

  const [row] = await db
    .insert(offenePosten)
    .values({
      mandantId,
      nummer,
      kundeId:       input.kundeId,
      kundeSnapshot,
      betragCent:    input.betragCent,
      ...(input.belegId ? { belegId: input.belegId } : {}),
      ...(sammelrechnungId ? { sammelrechnungId } : {}),
      ...(input.notiz   ? { notiz:   input.notiz   } : {}),
    })
    .returning()

  if (!row) throw new OffenerPostenError(500, 'Offener Posten konnte nicht erstellt werden')
  return holeOffenerPosten(db, row.id, mandantId)
}

/** Posten sperren und laden — zwei gleichzeitige Buchungen dürfen sich nicht überschreiben */
async function sperrePosten(tx: DbOrTx, id: string, mandantId: string) {
  const [op] = await tx.select().from(offenePosten)
    .where(and(eq(offenePosten.id, id), eq(offenePosten.mandantId, mandantId))).for('update').limit(1)
  if (!op) throw new OffenerPostenError(404, 'Offener Posten nicht gefunden')
  return { op, zahlungen: (op.zahlungen as Zahlungseingang[] | null) ?? [] }
}

export async function erfasseZahlung(
  db:        Db,
  id:        string,
  mandantId: string,
  input:     OffenerPostenZahlung,
): Promise<OffenerPostenResponse> {
  const heute = wienJetzt(new Date()).datum
  const datum = input.datum ?? heute
  if (datum > heute) throw new OffenerPostenError(400, 'Der Zahlungseingang kann nicht in der Zukunft liegen')

  return db.transaction(async (tx) => {
    const { op, zahlungen } = await sperrePosten(tx, id, mandantId)
    if (op.status === 'bezahlt') throw new OffenerPostenError(400, 'Dieser Posten ist bereits vollständig bezahlt')

    const neuBezahlt = op.bezahltCent + input.zahlungCent
    if (neuBezahlt > op.betragCent) {
      throw new OffenerPostenError(400, `Zahlung (${(input.zahlungCent / 100).toFixed(2)} €) übersteigt den Restbetrag (${((op.betragCent - op.bezahltCent) / 100).toFixed(2)} €)`)
    }
    const status: OffenerPostenStatus = neuBezahlt >= op.betragCent ? 'bezahlt' : 'teilbezahlt'
    await tx.update(offenePosten).set({
      bezahltCent: neuBezahlt,
      status,
      zahlungen:   [...zahlungen, { datum, betragCent: input.zahlungCent }],
      ...(input.notiz !== undefined && { notiz: input.notiz || null }),
      updatedAt:   new Date(),
    }).where(eq(offenePosten.id, id))
    return holeOffenerPosten(tx, id, mandantId)
  })
}

/** Irrtümlich erfasst: die letzte Zahlung zurücknehmen (ältere ohne Datum nur gemeinsam) */
export async function nimmZahlungZurueck(db: Db, id: string, mandantId: string): Promise<OffenerPostenResponse> {
  return db.transaction(async (tx) => {
    const { op, zahlungen } = await sperrePosten(tx, id, mandantId)
    if (op.bezahltCent <= 0) throw new OffenerPostenError(409, 'Zu diesem Posten ist keine Zahlung erfasst')
    const letzte      = zahlungen.at(-1)
    const bezahltCent = letzte ? Math.max(0, op.bezahltCent - letzte.betragCent) : 0
    await tx.update(offenePosten).set({
      bezahltCent,
      status:    bezahltCent > 0 ? 'teilbezahlt' : 'offen',
      zahlungen: zahlungen.slice(0, -1),
      updatedAt: new Date(),
    }).where(eq(offenePosten.id, id))
    return holeOffenerPosten(tx, id, mandantId)
  })
}

/** Mahnung vermerken: offene Rechnungen eines Kunden, gemeinsam in einem Brief. Dieselbe Stufe am selben Tag zählt einmal. */
export async function vermerkeMahnung(db: Db, mandantId: string, input: MahnungInput): Promise<OffenerPostenResponse[]> {
  const ids   = [...new Set(input.postenIds)].sort()
  const datum = wienJetzt(new Date()).datum
  return db.transaction(async (tx) => {
    const posten = await tx.select().from(offenePosten)
      .where(and(eq(offenePosten.mandantId, mandantId), inArray(offenePosten.id, ids))).orderBy(offenePosten.id).for('update')
    if (posten.length !== ids.length) throw new OffenerPostenError(404, 'Offener Posten nicht gefunden')
    if (posten.some(p => p.status === 'bezahlt')) throw new OffenerPostenError(409, 'Eine der Rechnungen ist inzwischen bezahlt')
    if (new Set(posten.map(p => p.kundeId)).size > 1 || !posten[0]!.kundeId) throw new OffenerPostenError(400, 'Eine Mahnung geht an genau einen Kunden')
    for (const p of posten) {
      const bisher = (p.mahnungen as Mahnung[] | null) ?? []
      if (bisher.some(m => m.datum === datum && m.stufe === input.stufe)) continue
      await tx.update(offenePosten).set({ mahnungen: [...bisher, { datum, stufe: input.stufe }], updatedAt: new Date() }).where(eq(offenePosten.id, p.id))
    }
    return Promise.all(ids.map(id => holeOffenerPosten(tx, id, mandantId)))
  })
}

// ---------------------------------------------------------------------------
// Statistik-Übersicht
// ---------------------------------------------------------------------------

export async function offenePostenStatistik(
  db:        Db,
  mandantId: string,
): Promise<{ anzahl: number; gesamtRestCent: number }> {
  const rows = await db
    .select({
      betragCent:  offenePosten.betragCent,
      bezahltCent: offenePosten.bezahltCent,
    })
    .from(offenePosten)
    .where(
      and(
        eq(offenePosten.mandantId, mandantId),
        // Nicht vollständig bezahlte Posten
        sql`${offenePosten.status} != 'bezahlt'`,
      ),
    )

  return {
    anzahl:        rows.length,
    gesamtRestCent: rows.reduce((s, r) => s + Math.max(0, r.betragCent - r.bezahltCent), 0),
  }
}
