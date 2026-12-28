import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type {
  AngebotPosition,
  LiferscheinInput,
  LiferscheinResponse,
  LiferscheinStatus,
  LiferscheinUpdate,
  KundeSnapshot,
  SammelrechnungInput,
  SammelrechnungResponse,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import {
  angebote,
  artikel,
  kunden,
  lieferscheine,
  mandanten,
  offenePosten,
  sammelrechnungen,
  seriennummern,
  wartungsvertraege,
} from '../db/schema.js'

import { erstelleOffenerPosten } from './offenerPosten.service.js'

export class LiferscheinError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

// ---------------------------------------------------------------------------
// DTO-Mapping
// ---------------------------------------------------------------------------

type LiferscheinRow = typeof lieferscheine.$inferSelect & {
  angebotNummer:         number | null
  wartungsvertragNummer: number | null
}

function toDto(row: LiferscheinRow): LiferscheinResponse {
  return {
    id:            row.id,
    nummer:        row.nummer,
    datum:         row.datum.toISOString(),
    status:        row.status as LiferscheinStatus,
    ...(row.angebotId             && { angebotId:             row.angebotId }),
    ...(row.angebotNummer != null && { angebotNummer:         row.angebotNummer }),
    ...(row.wartungsvertragId     && { wartungsvertragId:     row.wartungsvertragId }),
    ...(row.wartungsvertragNummer != null && { wartungsvertragNummer: row.wartungsvertragNummer }),
    ...(row.periode               && { periode:               row.periode }),
    positionen:    row.positionen as LiferscheinResponse['positionen'],
    ...(row.notiz         && { notiz: row.notiz }),
    ...(row.kundeSnapshot != null
      ? { kunde: row.kundeSnapshot as KundeSnapshot }
      : {}),
    createdAt:     row.createdAt.toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Queries mit Angebots-/Vertrags-Join (für angebotNummer / wartungsvertragNummer)
// ---------------------------------------------------------------------------

const lsSpalten = {
  id:                    lieferscheine.id,
  mandantId:             lieferscheine.mandantId,
  kasseId:               lieferscheine.kasseId,
  angebotId:             lieferscheine.angebotId,
  angebotNummer:         angebote.nummer,
  wartungsvertragId:     lieferscheine.wartungsvertragId,
  wartungsvertragNummer: wartungsvertraege.nummer,
  periode:               lieferscheine.periode,
  manuellVerrechnen:     lieferscheine.manuellVerrechnen,
  nummer:                lieferscheine.nummer,
  datum:                 lieferscheine.datum,
  status:                lieferscheine.status,
  notiz:                 lieferscheine.notiz,
  positionen:            lieferscheine.positionen,
  kundeId:               lieferscheine.kundeId,
  kundeSnapshot:         lieferscheine.kundeSnapshot,
  createdAt:             lieferscheine.createdAt,
  updatedAt:             lieferscheine.updatedAt,
}

function lsBasis(db: Db) {
  return db
    .select(lsSpalten)
    .from(lieferscheine)
    .leftJoin(angebote,          eq(lieferscheine.angebotId, angebote.id))
    .leftJoin(wartungsvertraege, eq(lieferscheine.wartungsvertragId, wartungsvertraege.id))
}

async function listeQuery(
  db:        Db,
  mandantId: string,
  opts: { kundeId?: string; angebotId?: string; wartungsvertragId?: string; status?: LiferscheinStatus; limit?: number } = {},
): Promise<LiferscheinRow[]> {
  const conditions = [eq(lieferscheine.mandantId, mandantId)]
  if (opts.kundeId)           conditions.push(eq(lieferscheine.kundeId,           opts.kundeId))
  if (opts.angebotId)         conditions.push(eq(lieferscheine.angebotId,         opts.angebotId))
  if (opts.wartungsvertragId) conditions.push(eq(lieferscheine.wartungsvertragId, opts.wartungsvertragId))
  if (opts.status)            conditions.push(eq(lieferscheine.status,            opts.status))

  return lsBasis(db)
    .where(and(...conditions))
    .orderBy(desc(lieferscheine.createdAt))
    .limit(opts.limit ?? 200)
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listeLiferscheine(
  db:        Db,
  mandantId: string,
  opts: { kundeId?: string; angebotId?: string; wartungsvertragId?: string; status?: LiferscheinStatus; limit?: number } = {},
): Promise<LiferscheinResponse[]> {
  const rows = await listeQuery(db, mandantId, opts)
  return rows.map(toDto)
}

export async function holeLiferschein(
  db:        Db,
  id:        string,
  mandantId: string,
): Promise<LiferscheinResponse> {
  const [row] = await lsBasis(db)
    .where(and(eq(lieferscheine.id, id), eq(lieferscheine.mandantId, mandantId)))
    .limit(1)
  if (!row) throw new LiferscheinError(404, 'Lieferschein nicht gefunden')
  return toDto(row)
}

export async function erstelleLiferschein(
  db:        Db,
  mandantId: string,
  input:     LiferscheinInput,
): Promise<LiferscheinResponse> {
  return db.transaction(async (tx) => {
    // Angebot laden + validieren
    const [angebot] = await tx
      .select()
      .from(angebote)
      .where(and(eq(angebote.id, input.angebotId), eq(angebote.mandantId, mandantId)))
      .limit(1)
    if (!angebot) throw new LiferscheinError(404, 'Angebot nicht gefunden')

    // Positionen kopieren; Seriennummern-Zuweisungen validieren und auf die Positionen setzen
    const positionen = (angebot.positionen as AngebotPosition[]).map(p => ({ ...p }))
    for (const z of input.serialZuweisungen ?? []) {
      const pos = positionen[z.positionIndex]
      if (!pos)           throw new LiferscheinError(400, 'Ungültiger Positions-Index')
      if (!pos.artikelId) throw new LiferscheinError(400, `Position „${pos.bezeichnung}" hat keinen Artikel-Bezug für Seriennummern`)
      if (z.seriennummern.length !== Math.round(pos.menge)) {
        throw new LiferscheinError(400, `Für „${pos.bezeichnung}" müssen genau ${Math.round(pos.menge)} Seriennummern gewählt werden`)
      }
      // Verfügbarkeit im Pool prüfen (dieser Artikel, Status verfügbar)
      const frei = await tx
        .select({ sn: seriennummern.seriennummer })
        .from(seriennummern)
        .where(and(
          eq(seriennummern.mandantId, mandantId),
          eq(seriennummern.artikelId, pos.artikelId),
          inArray(seriennummern.seriennummer, z.seriennummern),
          eq(seriennummern.status, 'verfuegbar'),
        ))
      if (frei.length !== new Set(z.seriennummern).size) {
        throw new LiferscheinError(409, `Eine gewählte Seriennummer für „${pos.bezeichnung}" ist nicht mehr verfügbar`)
      }
      pos.seriennummern = z.seriennummern
    }

    // Führt der Artikel Seriennummern, MUSS der Lieferschein sie tragen (Aufdruck auf Lieferschein und Rechnung)
    const artikelIds = [...new Set(positionen.map(p => p.artikelId).filter((id): id is string => !!id))]
    if (artikelIds.length > 0) {
      const serialArtikel = await tx
        .select({ id: artikel.id })
        .from(artikel)
        .where(and(eq(artikel.mandantId, mandantId), inArray(artikel.id, artikelIds), eq(artikel.seriennummernAktiv, true)))
      const serialIds = new Set(serialArtikel.map(a => a.id))
      for (const pos of positionen) {
        if (pos.artikelId && serialIds.has(pos.artikelId) && !(pos.seriennummern && pos.seriennummern.length > 0)) {
          throw new LiferscheinError(400,
            `Für „${pos.bezeichnung}" müssen Seriennummern gewählt werden — bitte den Lieferschein auf der Seite „Angebote" erstellen`)
        }
      }
    }

    // Nächste Lieferscheinnummer
    const numRows = await tx
      .select({ n: sql<number>`COALESCE(MAX(${lieferscheine.nummer}), 0) + 1` })
      .from(lieferscheine)
      .where(eq(lieferscheine.mandantId, mandantId))
    const nummer = numRows[0]?.n ?? 1

    const [row] = await tx
      .insert(lieferscheine)
      .values({
        mandantId,
        kasseId:    angebot.kasseId,
        angebotId:  angebot.id,
        nummer,
        positionen,
        ...(input.notiz       ? { notiz:         input.notiz }          : {}),
        ...(angebot.kundeId   ? { kundeId:       angebot.kundeId }       : {}),
        ...(angebot.kundeSnapshot ? { kundeSnapshot: angebot.kundeSnapshot } : {}),
      })
      .returning()
    if (!row) throw new LiferscheinError(500, 'Lieferschein konnte nicht erstellt werden')

    // Gewählte Seriennummern als verkauft markieren + mit dem Lieferschein verknüpfen
    for (const z of input.serialZuweisungen ?? []) {
      const pos = positionen[z.positionIndex]!
      await tx
        .update(seriennummern)
        .set({ status: 'verkauft', verkauftAm: new Date(), lieferscheinId: row.id })
        .where(and(
          eq(seriennummern.mandantId, mandantId),
          eq(seriennummern.artikelId, pos.artikelId!),
          inArray(seriennummern.seriennummer, z.seriennummern),
          eq(seriennummern.status, 'verfuegbar'),
        ))
    }

    return toDto({ ...row, angebotNummer: angebot.nummer, wartungsvertragNummer: null })
  })
}

export async function aktualisiereLiferschein(
  db:        Db,
  id:        string,
  mandantId: string,
  input:     LiferscheinUpdate,
): Promise<LiferscheinResponse> {
  const [row] = await db
    .update(lieferscheine)
    .set({
      ...(input.status !== undefined && { status:    input.status }),
      ...(input.notiz  !== undefined && { notiz:     input.notiz || null }),
      updatedAt: new Date(),
    })
    .where(and(eq(lieferscheine.id, id), eq(lieferscheine.mandantId, mandantId)))
    .returning()

  if (!row) throw new LiferscheinError(404, 'Lieferschein nicht gefunden')
  return holeLiferschein(db, row.id, mandantId)
}

// ---------------------------------------------------------------------------
// Sammelrechnung
// ---------------------------------------------------------------------------

export interface SammelrechnungZusatz {
  /** Aus diesem Wartungsvertrag entstanden */
  wartungsvertragId?: string
  /** Automatischer Mailversand an diese Adresse vorgesehen */
  emailEmpfaenger?: string
  /** Ergänzung zur Notiz des offenen Postens, z. B. „Wartungsvertrag W-0001" */
  postenNotiz?: string
}

export async function erstelleSammelrechnung(
  db:        Db,
  mandantId: string,
  input:     SammelrechnungInput,
  zusatz:    SammelrechnungZusatz = {},
): Promise<SammelrechnungResponse> {
  if (input.lieferscheinIds.length === 0)
    throw new LiferscheinError(400, 'Mindestens ein Lieferschein erforderlich')

  // Alle Lieferscheine laden
  const rows = await lsBasis(db)
    .where(
      and(
        eq(lieferscheine.mandantId, mandantId),
        inArray(lieferscheine.id, input.lieferscheinIds),
      ),
    )

  if (rows.length === 0)
    throw new LiferscheinError(404, 'Keine gültigen Lieferscheine gefunden')

  if (rows.some(r => r.status !== 'offen'))
    throw new LiferscheinError(400, 'Nur offene Lieferscheine können zu einer Sammelrechnung zusammengefasst werden')

  // Gesamtbetrag über alle Positionen
  type Pos = { einzelpreisBreutto: number; menge: number }
  const gesamtbetragCent = rows.reduce((sum, r) => {
    const positionen = r.positionen as Pos[]
    return sum + positionen.reduce((s, p) => s + Math.round(p.einzelpreisBreutto * p.menge), 0)
  }, 0)

  // Kunde vom ersten Lieferschein
  const ersterRow    = rows[0]!
  const kundeId      = ersterRow.kundeId      ?? undefined
  const kundeSnapshot = ersterRow.kundeSnapshot ?? undefined

  // Atomar: Lieferscheine „einlösen" (offen → abgeschlossen) und Rechnung anlegen. Greift ein
  // zweiter Aufruf (Doppelklick, paralleler Lauf) zugleich zu, bekommt nur einer die Lieferscheine.
  const srRow = await db.transaction(async (tx) => {
    const eingeloest = await tx
      .update(lieferscheine)
      .set({ status: 'abgeschlossen', updatedAt: new Date() })
      .where(and(
        eq(lieferscheine.mandantId, mandantId),
        inArray(lieferscheine.id, input.lieferscheinIds),
        eq(lieferscheine.status, 'offen'),
      ))
      .returning({ id: lieferscheine.id })
    if (eingeloest.length !== rows.length)
      throw new LiferscheinError(409, 'Die Lieferscheine wurden inzwischen schon verrechnet')

    const numRows = await tx
      .select({ n: sql<number>`COALESCE(MAX(${sammelrechnungen.nummer}), 0) + 1` })
      .from(sammelrechnungen)
      .where(eq(sammelrechnungen.mandantId, mandantId))
    const nummer = numRows[0]?.n ?? 1

    // Zahlungsziel und Hinweis einfrieren: Ein Nachdruck darf sich nicht ändern, wenn der Kunde später anders steht
    const [kunde] = kundeId
      ? await tx.select({ tage: kunden.zahlungszielTage, hinweis: kunden.rechnungshinweis })
          .from(kunden).where(and(eq(kunden.id, kundeId), eq(kunden.mandantId, mandantId))).limit(1)
      : []
    const [betrieb] = await tx.select({ tage: mandanten.rechnungZahlungszielTage })
      .from(mandanten).where(eq(mandanten.id, mandantId)).limit(1)

    const [neu] = await tx
      .insert(sammelrechnungen)
      .values({
        mandantId,
        nummer,
        lieferscheinIds:  input.lieferscheinIds,
        gesamtbetragCent,
        ...(kundeId       ? { kundeId }        : {}),
        ...(kundeSnapshot ? { kundeSnapshot }  : {}),
        ...(zusatz.wartungsvertragId ? { wartungsvertragId: zusatz.wartungsvertragId } : {}),
        ...(zusatz.emailEmpfaenger   ? { emailEmpfaenger:   zusatz.emailEmpfaenger }   : {}),
        zahlungszielTage: kunde?.tage ?? betrieb?.tage ?? null,
        rechnungshinweis: kunde?.hinweis ?? null,
      })
      .returning()
    if (!neu) throw new LiferscheinError(500, 'Sammelrechnung konnte nicht erstellt werden')

    // Forderung im selben Zug: Eine Rechnung ohne offenen Posten fiele beim Nachsehen der Außenstände durch.
    // Ohne Kunden (oder ohne Betrag) gibt es nichts zu verfolgen.
    if (kundeId && gesamtbetragCent > 0) {
      const srNr = `SR-${String(nummer).padStart(4, '0')}`
      await erstelleOffenerPosten(tx, mandantId, {
        kundeId,
        betragCent: gesamtbetragCent,
        notiz: zusatz.postenNotiz ? `Sammelrechnung ${srNr} – ${zusatz.postenNotiz}` : `Rechnung ${srNr}`,
      }, neu.id)
    }
    return neu
  })

  // Sortierte DTOs zurückgeben
  const sortedRows = [...rows].sort((a, b) => a.nummer - b.nummer)

  return {
    id:               srRow.id,
    nummer:           srRow.nummer,
    datum:            srRow.datum.toISOString(),
    ...(kundeSnapshot ? { kunde: kundeSnapshot as KundeSnapshot } : {}),
    lieferscheine:    sortedRows.map(l => toDto({ ...l, status: 'abgeschlossen' })),
    gesamtbetragCent,
    ...(srRow.wartungsvertragId && { wartungsvertragId: srRow.wartungsvertragId }),
    ...(srRow.emailEmpfaenger   && { emailEmpfaenger:   srRow.emailEmpfaenger }),
    ...(srRow.zahlungszielTage != null && { zahlungszielTage: srRow.zahlungszielTage }),
    ...(srRow.rechnungshinweis  && { rechnungshinweis:  srRow.rechnungshinweis }),
    createdAt:        srRow.createdAt.toISOString(),
  }
}
// ---------------------------------------------------------------------------
// Sammelrechnungen lesen (Archiv + Ausgabe)
// ---------------------------------------------------------------------------

/** Baut die Response einer gespeicherten Sammelrechnung inkl. ihrer Lieferscheine. */
async function srZuDto(
  db:  Db,
  row: typeof sammelrechnungen.$inferSelect,
  mandantId: string,
): Promise<SammelrechnungResponse> {
  const ids = (row.lieferscheinIds as string[]) ?? []
  const lsRows = ids.length === 0 ? [] : await lsBasis(db)
    .where(and(eq(lieferscheine.mandantId, mandantId), inArray(lieferscheine.id, ids)))

  return {
    id:               row.id,
    nummer:           row.nummer,
    datum:            row.datum.toISOString(),
    ...(row.kundeSnapshot ? { kunde: row.kundeSnapshot as KundeSnapshot } : {}),
    lieferscheine:    [...lsRows].sort((a, b) => a.nummer - b.nummer).map(toDto),
    gesamtbetragCent: row.gesamtbetragCent,
    ...(row.wartungsvertragId && { wartungsvertragId: row.wartungsvertragId }),
    ...(row.emailEmpfaenger   && { emailEmpfaenger:   row.emailEmpfaenger }),
    ...(row.emailVersandtAm   && { emailVersandtAm:   row.emailVersandtAm.toISOString() }),
    ...(row.emailFehler       && { emailFehler:       row.emailFehler }),
    ...(row.buchhaltungGedrucktAm && { buchhaltungGedrucktAm: row.buchhaltungGedrucktAm.toISOString() }),
    ...(row.freigegebenAm && { freigegebenAm: row.freigegebenAm.toISOString() }),
    ...(row.storniertAm && { storniertAm: row.storniertAm.toISOString() }),
    ...(row.stornoGrund && { stornoGrund: row.stornoGrund }),
    ...(row.stornoNummer != null && { stornoNummer: row.stornoNummer }),
    ...(row.stornoEmailVersandtAm && { stornoEmailVersandtAm: row.stornoEmailVersandtAm.toISOString() }),
    ...(row.stornoEmailFehler && { stornoEmailFehler: row.stornoEmailFehler }),
    ...(row.zahlungszielTage != null && { zahlungszielTage: row.zahlungszielTage }),
    ...(row.rechnungshinweis && { rechnungshinweis: row.rechnungshinweis }),
    createdAt:        row.createdAt.toISOString(),
  }
}

/**
 * Storniert eine Sammelrechnung: Die Rechnung bleibt mit ihrer Nummer erhalten (als storniert gekennzeichnet),
 * ihre Lieferscheine werden wieder offen und sind erneut verrechenbar, der zugehörige offene Posten entfällt.
 * Mit erfasster Zahlung ist kein Storno möglich — die Zahlung muss zuerst geklärt werden.
 */
export async function storniereSammelrechnung(
  db:        Db,
  mandantId: string,
  id:        string,
  grund?:    string,
): Promise<SammelrechnungResponse> {
  await db.transaction(async (tx) => {
    const [sr] = await tx.select().from(sammelrechnungen)
      .where(and(eq(sammelrechnungen.id, id), eq(sammelrechnungen.mandantId, mandantId)))
      .for('update').limit(1)
    if (!sr) throw new LiferscheinError(404, 'Sammelrechnung nicht gefunden')
    if (sr.storniertAm) throw new LiferscheinError(409, 'Diese Rechnung ist bereits storniert')

    const [op] = await tx.select().from(offenePosten).where(eq(offenePosten.sammelrechnungId, id)).limit(1)
    if (op && op.bezahltCent > 0) {
      throw new LiferscheinError(409, 'Zu dieser Rechnung wurde schon eine Zahlung erfasst — bitte zuerst die Zahlung klären')
    }
    if (op) await tx.delete(offenePosten).where(eq(offenePosten.id, op.id))

    // Die Stornorechnung bekommt ihre eigene, lückenlose Nummer
    const [n] = await tx
      .select({ n: sql<number>`COALESCE(MAX(${sammelrechnungen.stornoNummer}), 0) + 1` })
      .from(sammelrechnungen).where(eq(sammelrechnungen.mandantId, mandantId))
    await tx.update(sammelrechnungen)
      .set({ storniertAm: new Date(), stornoGrund: grund || null, stornoNummer: n?.n ?? 1 })
      .where(eq(sammelrechnungen.id, id))

    const ids = (sr.lieferscheinIds as string[]) ?? []
    if (ids.length > 0) {
      await tx.update(lieferscheine)
        .set({ status: 'offen', manuellVerrechnen: true, updatedAt: new Date() })
        .where(and(eq(lieferscheine.mandantId, mandantId), inArray(lieferscheine.id, ids)))
    }
  })
  return holeSammelrechnung(db, id, mandantId)
}

export async function listeSammelrechnungen(
  db:        Db,
  mandantId: string,
  opts: { kundeId?: string; limit?: number } = {},
): Promise<SammelrechnungResponse[]> {
  const bedingungen = [eq(sammelrechnungen.mandantId, mandantId)]
  if (opts.kundeId) bedingungen.push(eq(sammelrechnungen.kundeId, opts.kundeId))

  const rows = await db
    .select()
    .from(sammelrechnungen)
    .where(and(...bedingungen))
    .orderBy(desc(sammelrechnungen.datum))
    .limit(opts.limit ?? 200)

  return Promise.all(rows.map(r => srZuDto(db, r, mandantId)))
}

export async function holeSammelrechnung(
  db:        Db,
  id:        string,
  mandantId: string,
): Promise<SammelrechnungResponse> {
  const [row] = await db
    .select()
    .from(sammelrechnungen)
    .where(and(eq(sammelrechnungen.id, id), eq(sammelrechnungen.mandantId, mandantId)))
    .limit(1)
  if (!row) throw new LiferscheinError(404, 'Sammelrechnung nicht gefunden')
  return srZuDto(db, row, mandantId)
}
