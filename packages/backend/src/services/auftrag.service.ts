/**
 * Kundenaufträge: Angebot → Auftrag → Lieferschein(e) → Rechnung.
 *
 * Was geliefert ist, steht nirgends doppelt: Jede Lieferscheinposition nennt ihre Auftragsposition (`auftragPos`),
 * der Lieferstand wird daraus summiert. Ein stornierter Lieferschein zählt nicht mehr mit.
 */

import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm'
import {
  belegsumme,
  type AngebotPosition,
  type AuftragInput,
  type AuftragResponse,
  type AuftragUpdate,
  type KundenauftragStatus,
  type KundeSnapshot,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { angebote, kassen, kundenauftraege, lieferscheine } from '../db/schema.js'
import { bereitePositionenVor, ladeBelegvorgaben, naechsteBelegnummer } from './auftragsbeleg.service.js'
import type { DbOrTx } from './bestandteil.service.js'
import { ladeKundeSnapshot } from './kunde.service.js'

export class AuftragError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

type AuftragRow = typeof kundenauftraege.$inferSelect
type LsKurz = { id: string; auftragId: string | null; nummer: number; datum: Date; status: string; positionen: unknown }

/** Mengen gelten als gleich, wenn sie sich nur um Gleitkomma-Rauschen unterscheiden */
const GENAU = 1e-6
const glatt = (n: number) => Math.round(n * 1e6) / 1e6

function summiereGeliefert(positionen: AngebotPosition[], ls: LsKurz[]): number[] {
  const summe = positionen.map(() => 0)
  for (const l of ls) {
    if (l.status === 'storniert') continue
    for (const p of l.positionen as AngebotPosition[]) {
      if (p.auftragPos !== undefined && p.auftragPos < summe.length) summe[p.auftragPos]! += p.menge
    }
  }
  return summe.map(glatt)
}

async function ladeLieferscheine(db: DbOrTx, auftragIds: string[]): Promise<LsKurz[]> {
  if (auftragIds.length === 0) return []
  return db.select({
    id: lieferscheine.id, auftragId: lieferscheine.auftragId, nummer: lieferscheine.nummer,
    datum: lieferscheine.datum, status: lieferscheine.status, positionen: lieferscheine.positionen,
  }).from(lieferscheine).where(inArray(lieferscheine.auftragId, auftragIds)).orderBy(asc(lieferscheine.nummer))
}

function toDto(row: AuftragRow, angebotNummer: number | null, ls: LsKurz[]): AuftragResponse {
  const positionen = row.positionen as AngebotPosition[]
  return {
    id:               row.id,
    nummer:           row.nummer,
    datum:            row.datum.toISOString(),
    status:           row.status as KundenauftragStatus,
    ...(row.angebotId         && { angebotId: row.angebotId }),
    ...(angebotNummer != null && { angebotNummer }),
    positionen,
    geliefert:        summiereGeliefert(positionen, ls),
    lieferscheine:    ls.map(l => ({ id: l.id, nummer: l.nummer, datum: l.datum.toISOString(), status: l.status })),
    gesamtbetragCent: row.gesamtbetragCent,
    ...(row.notiz && { notiz: row.notiz }),
    ...(row.kundeSnapshot != null ? { kunde: row.kundeSnapshot as KundeSnapshot } : {}),
    createdAt:        row.createdAt.toISOString(),
  }
}

export async function listeAuftraege(
  db: Db, mandantId: string, opts: { status?: KundenauftragStatus[]; kundeId?: string; limit?: number } = {},
): Promise<AuftragResponse[]> {
  const rows = await db
    .select({ auftrag: kundenauftraege, angebotNummer: angebote.nummer })
    .from(kundenauftraege).leftJoin(angebote, eq(kundenauftraege.angebotId, angebote.id))
    .where(and(
      eq(kundenauftraege.mandantId, mandantId),
      ...(opts.status?.length ? [inArray(kundenauftraege.status, opts.status)] : []),
      ...(opts.kundeId        ? [eq(kundenauftraege.kundeId, opts.kundeId)]    : []),
    ))
    .orderBy(desc(kundenauftraege.createdAt)).limit(opts.limit ?? 200)
  const ls = await ladeLieferscheine(db, rows.map(r => r.auftrag.id))
  return rows.map(r => toDto(r.auftrag, r.angebotNummer, ls.filter(l => l.auftragId === r.auftrag.id)))
}

export async function holeAuftrag(db: DbOrTx, id: string, mandantId: string): Promise<AuftragResponse> {
  const [r] = await db
    .select({ auftrag: kundenauftraege, angebotNummer: angebote.nummer })
    .from(kundenauftraege).leftJoin(angebote, eq(kundenauftraege.angebotId, angebote.id))
    .where(and(eq(kundenauftraege.id, id), eq(kundenauftraege.mandantId, mandantId))).limit(1)
  if (!r) throw new AuftragError(404, 'Auftrag nicht gefunden')
  return toDto(r.auftrag, r.angebotNummer, await ladeLieferscheine(db, [id]))
}

async function kundeFuer(db: DbOrTx, kundeId: string, mandantId: string): Promise<KundeSnapshot> {
  try { return await ladeKundeSnapshot(db as Db, kundeId, mandantId) }
  catch { throw new AuftragError(404, 'Kunde nicht gefunden') }
}

export async function erstelleAuftrag(db: Db, mandantId: string, input: AuftragInput): Promise<AuftragResponse> {
  return db.transaction(async (tx) => {
    const { netto, format } = await ladeBelegvorgaben(tx, mandantId)
    let quelle: { kasseId: string; angebotId: string | null; kundeId: string | null; kunde: unknown; positionen: AngebotPosition[]; notiz: string | null }

    if (input.angebotId) {
      // Sperren, damit ein Doppelklick nicht zwei Aufträge aus einem Angebot macht
      const [a] = await tx.select().from(angebote)
        .where(and(eq(angebote.id, input.angebotId), eq(angebote.mandantId, mandantId))).for('update').limit(1)
      if (!a) throw new AuftragError(404, 'Angebot nicht gefunden')
      const [schon] = await tx.select({ id: kundenauftraege.id }).from(kundenauftraege)
        .where(and(eq(kundenauftraege.angebotId, a.id), ne(kundenauftraege.status, 'storniert'))).limit(1)
      if (schon) throw new AuftragError(409, 'Aus diesem Angebot gibt es schon einen Auftrag')
      await tx.update(angebote).set({ status: 'angenommen', updatedAt: new Date() }).where(eq(angebote.id, a.id))
      quelle = { kasseId: a.kasseId, angebotId: a.id, kundeId: a.kundeId, kunde: a.kundeSnapshot, positionen: a.positionen as AngebotPosition[], notiz: a.notiz }
    } else {
      const [k] = await tx.select({ id: kassen.id }).from(kassen)
        .where(and(eq(kassen.id, input.kasseId!), eq(kassen.mandantId, mandantId))).limit(1)
      if (!k) throw new AuftragError(404, 'Kasse nicht gefunden')
      quelle = { kasseId: k.id, angebotId: null, kundeId: input.kundeId!, kunde: await kundeFuer(tx, input.kundeId!, mandantId), positionen: input.positionen!, notiz: null }
    }

    const positionen = await bereitePositionenVor(tx, mandantId, quelle.positionen, netto)
    const [row] = await tx.insert(kundenauftraege).values({
      mandantId,
      kasseId:          quelle.kasseId,
      angebotId:        quelle.angebotId,
      nummer:           await naechsteBelegnummer(tx, mandantId, 'auftrag', format),
      positionen,
      gesamtbetragCent: belegsumme(positionen),
      notiz:            input.notiz || quelle.notiz,
      kundeId:          quelle.kundeId,
      ...(quelle.kunde ? { kundeSnapshot: quelle.kunde } : {}),
    }).returning({ id: kundenauftraege.id })
    if (!row) throw new AuftragError(500, 'Auftrag konnte nicht angelegt werden')
    return holeAuftrag(tx, row.id, mandantId)
  })
}

export async function aktualisiereAuftrag(db: Db, id: string, mandantId: string, input: AuftragUpdate): Promise<AuftragResponse> {
  return db.transaction(async (tx) => {
    const { row, geliefert } = await sperreAuftrag(tx, id, mandantId)
    const teilgeliefert = geliefert.some(m => m > GENAU)
    if (row.status === 'storniert') throw new AuftragError(409, 'Dieser Auftrag ist storniert')
    if (teilgeliefert && (input.positionen || input.kundeId)) {
      throw new AuftragError(409, 'Zu diesem Auftrag wurde schon geliefert. Positionen und Kunde lassen sich nicht mehr ändern')
    }
    if (teilgeliefert && input.status === 'storniert') {
      throw new AuftragError(409, 'Zu diesem Auftrag wurde schon geliefert. Zuerst die Lieferscheine stornieren oder den Auftrag abschließen')
    }
    const positionen = input.positionen
      ? await bereitePositionenVor(tx, mandantId, input.positionen, (await ladeBelegvorgaben(tx, mandantId)).netto)
      : undefined
    await tx.update(kundenauftraege).set({
      ...(positionen && { positionen, gesamtbetragCent: belegsumme(positionen) }),
      ...(input.kundeId && { kundeId: input.kundeId, kundeSnapshot: await kundeFuer(tx, input.kundeId, mandantId) }),
      ...(input.notiz  !== undefined && { notiz: input.notiz || null }),
      ...(input.status !== undefined && { status: input.status }),
      updatedAt: new Date(),
    }).where(eq(kundenauftraege.id, id))
    // „Wieder öffnen" heißt: zurück auf den Stand, den die Lieferscheine ergeben
    if (input.status === 'offen') await aktualisiereLieferstand(tx, id)
    return holeAuftrag(tx, id, mandantId)
  })
}

/** Auftrag für eine Lieferung sperren: Zwei gleichzeitige Lieferscheine dürfen nicht beide den Rest nehmen. */
export async function sperreAuftrag(tx: DbOrTx, id: string, mandantId: string): Promise<{ row: AuftragRow; geliefert: number[] }> {
  const [row] = await tx.select().from(kundenauftraege)
    .where(and(eq(kundenauftraege.id, id), eq(kundenauftraege.mandantId, mandantId))).for('update').limit(1)
  if (!row) throw new AuftragError(404, 'Auftrag nicht gefunden')
  return { row, geliefert: summiereGeliefert(row.positionen as AngebotPosition[], await ladeLieferscheine(tx, [id])) }
}

/** Positionen der nächsten Lieferung mit `auftragPos`; ohne `mengen` alles, was noch offen ist. Menge 0 = wird nicht geliefert. */
export function lieferPositionen(
  auftrag: { row: AuftragRow; geliefert: number[] }, mengen: { positionIndex: number; menge: number }[] | undefined,
): AngebotPosition[] {
  const { row, geliefert } = auftrag
  if (row.status === 'storniert' || row.status === 'abgeschlossen') {
    throw new AuftragError(409, `Dieser Auftrag ist ${row.status}`)
  }
  const positionen = row.positionen as AngebotPosition[]
  const gewuenscht = mengen && new Map(mengen.map(m => [m.positionIndex, m.menge]))
  if (mengen && (gewuenscht!.size !== mengen.length || mengen.some(m => !positionen[m.positionIndex]))) {
    throw new AuftragError(400, 'Ungültiger Positions-Index')
  }
  return positionen.map((p, i) => {
    const rest  = glatt(p.menge - geliefert[i]!)
    const menge = gewuenscht ? gewuenscht.get(i) ?? 0 : Math.max(0, rest)
    if (menge > rest + GENAU) {
      throw new AuftragError(409, `Von „${p.bezeichnung}" sind nur noch ${Math.max(0, rest)} offen`)
    }
    return { ...p, menge, auftragPos: i }
  })
}

/** Status aus den Lieferscheinen ableiten (nach Lieferung, Storno oder Wiederöffnen) */
export async function aktualisiereLieferstand(tx: DbOrTx, id: string): Promise<void> {
  const [row] = await tx.select().from(kundenauftraege).where(eq(kundenauftraege.id, id)).limit(1)
  if (!row || row.status === 'storniert' || row.status === 'abgeschlossen') return
  const positionen = row.positionen as AngebotPosition[]
  const geliefert  = summiereGeliefert(positionen, await ladeLieferscheine(tx, [id]))
  const status: KundenauftragStatus =
    positionen.every((p, i) => geliefert[i]! >= p.menge - GENAU) ? 'geliefert'
    : geliefert.some(m => m > GENAU) ? 'teilgeliefert' : 'offen'
  await tx.update(kundenauftraege).set({ status, updatedAt: new Date() }).where(eq(kundenauftraege.id, id))
}
