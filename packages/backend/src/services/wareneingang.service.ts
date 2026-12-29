/**
 * Wareneingänge — Lieferung eines Lieferanten mit seiner Rechnung.
 *
 * Beim Erfassen kommt die Ware ins Lager, der Einkaufspreis wird am Artikel gemerkt und die (freiwilligen)
 * Seriennummern stehen beim Lieferschein zur Auswahl. Rechnungsdaten und Zahlung lassen sich jederzeit ergänzen;
 * falsche Artikel oder Mengen werden storniert und neu erfasst.
 */

import { and, desc, eq, inArray, isNull, like, sql } from 'drizzle-orm'
import type { Wareneingang, WareneingangInput, WareneingangPosition, WareneingangUpdate } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { artikel, lagerbuchungen, lieferanten, seriennummern, wareneingaenge } from '../db/schema.js'
import { aendereBestand, bucheLager, LagerError } from './lagerbuchung.service.js'
import type { DbOrTx } from './bestandteil.service.js'

type Zeile = typeof wareneingaenge.$inferSelect

const toDto = (w: Zeile, lieferantName: string): Wareneingang => ({
  id: w.id, nummer: w.nummer, lieferantId: w.lieferantId, lieferantName, datum: w.datum,
  rechnungsnummer: w.rechnungsnummer, rechnungsdatum: w.rechnungsdatum, rechnungsbetragCent: w.rechnungsbetragCent,
  faelligAm: w.faelligAm, bezahltAm: w.bezahltAm, notiz: w.notiz, positionen: w.positionen as WareneingangPosition[],
  warenwertCent: w.warenwertCent, benutzer: w.benutzer,
  storniertAm: w.storniertAm?.toISOString() ?? null, createdAt: w.createdAt.toISOString(),
})

const basis = (db: DbOrTx) => db.select({ w: wareneingaenge, name: lieferanten.name }).from(wareneingaenge)
  .innerJoin(lieferanten, eq(lieferanten.id, wareneingaenge.lieferantId))

export async function listeWareneingaenge(db: Db, mandantId: string): Promise<Wareneingang[]> {
  const rows = await basis(db).where(eq(wareneingaenge.mandantId, mandantId))
    .orderBy(desc(wareneingaenge.datum), desc(wareneingaenge.nummer))
  return rows.map(r => toDto(r.w, r.name))
}

async function hole(db: DbOrTx, mandantId: string, id: string): Promise<Wareneingang> {
  const [r] = await basis(db).where(and(eq(wareneingaenge.id, id), eq(wareneingaenge.mandantId, mandantId))).limit(1)
  if (!r) throw new LagerError(404, 'Wareneingang nicht gefunden')
  return toDto(r.w, r.name)
}

export async function naechsteNummer(tx: DbOrTx, mandantId: string, jahr: string): Promise<string> {
  // Zwei gleichzeitige Erfassungen sollen nicht dieselbe Nummer ziehen
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`wareneingang:${mandantId}`}))`)
  const prefix = `WE${jahr}`
  const [r] = await tx.select({ max: sql<number | null>`max(substring(${wareneingaenge.nummer} from ${prefix.length + 1}::int)::int)` })
    .from(wareneingaenge).where(and(eq(wareneingaenge.mandantId, mandantId), like(wareneingaenge.nummer, `${prefix}%`)))
  return `${prefix}${String((r?.max ?? 0) + 1).padStart(3, '0')}`
}

/** Dieselbe Rechnung desselben Lieferanten nicht zweimal einbuchen */
async function pruefeRechnungsnummer(tx: DbOrTx, mandantId: string, lieferantId: string, nummer: string, ausser?: string): Promise<void> {
  const doppelt = await tx.select({ id: wareneingaenge.id, nummer: wareneingaenge.nummer }).from(wareneingaenge).where(and(
    eq(wareneingaenge.mandantId, mandantId), eq(wareneingaenge.lieferantId, lieferantId), isNull(wareneingaenge.storniertAm),
    sql`lower(${wareneingaenge.rechnungsnummer}) = lower(${nummer})`,
  ))
  const andere = doppelt.find(d => d.id !== ausser)
  if (andere) throw new LagerError(409, `Rechnung ${nummer} dieses Lieferanten ist schon als ${andere.nummer} erfasst`)
}

export async function erfasseWareneingang(db: Db, mandantId: string, benutzer: string, input: WareneingangInput): Promise<Wareneingang> {
  return db.transaction(async (tx) => {
    const [lieferant] = await tx.select({ id: lieferanten.id }).from(lieferanten)
      .where(and(eq(lieferanten.id, input.lieferantId), eq(lieferanten.mandantId, mandantId))).limit(1)
    if (!lieferant) throw new LagerError(404, 'Lieferant nicht gefunden')
    const nummer = await naechsteNummer(tx, mandantId, input.datum.slice(0, 4))
    if (input.rechnungsnummer) await pruefeRechnungsnummer(tx, mandantId, input.lieferantId, input.rechnungsnummer)

    const stamm = new Map((await tx.select({ id: artikel.id, bezeichnung: artikel.bezeichnung, sn: artikel.seriennummernAktiv }).from(artikel)
      .where(and(eq(artikel.mandantId, mandantId), inArray(artikel.id, input.positionen.map(p => p.artikelId))))).map(a => [a.id, a]))
    const positionen = input.positionen.map((p): WareneingangPosition => {
      const a = stamm.get(p.artikelId)
      if (!a) throw new LagerError(404, 'Artikel nicht gefunden')
      const sn = p.seriennummern ?? []
      if (new Set(sn).size !== sn.length) throw new LagerError(400, `Für „${a.bezeichnung}" ist eine Seriennummer doppelt angegeben`)
      if (sn.length > 0 && !a.sn) throw new LagerError(400, `Für „${a.bezeichnung}" ist die Seriennummern-Verwaltung nicht aktiv`)
      return { artikelId: a.id, bezeichnung: a.bezeichnung, menge: p.menge, einkaufspreisCent: p.einkaufspreisCent ?? null, seriennummern: sn }
    })

    const [w] = await tx.insert(wareneingaenge).values({
      mandantId, nummer, lieferantId: input.lieferantId, datum: input.datum, ...rechnungsfelder(input), positionen,
      warenwertCent: positionen.reduce((s, p) => s + p.menge * (p.einkaufspreisCent ?? 0), 0), benutzer: benutzer.slice(0, 120),
    }).returning({ id: wareneingaenge.id })

    for (const p of positionen) {
      await bucheLager(tx, mandantId, {
        artikelId: p.artikelId, art: 'wareneingang', datum: input.datum, benutzer, delta: p.menge, wareneingangId: w!.id,
        einkaufspreisCent: p.einkaufspreisCent ?? undefined, seriennummern: p.seriennummern, lagerFuehren: true,
      })
      await tx.update(artikel).set({
        lieferantId: sql`COALESCE(${artikel.lieferantId}, ${input.lieferantId}::uuid)`,
        ...(p.einkaufspreisCent !== null ? { einkaufspreisCent: p.einkaufspreisCent } : {}),
      }).where(and(eq(artikel.id, p.artikelId), eq(artikel.mandantId, mandantId)))
      if (p.seriennummern.length > 0) await erfasseSerien(tx, mandantId, w!.id, p)
    }
    return hole(tx, mandantId, w!.id)
  })
}

/**
 * Neue Nummern anlegen. Gibt es eine schon ohne Wareneingang — vorab erfasst oder beim Liefern eingetippt, weil der
 * Wareneingang noch fehlte —, wird sie diesem Eingang zugeordnet und behält ihren Status.
 */
async function erfasseSerien(tx: DbOrTx, mandantId: string, wareneingangId: string, p: WareneingangPosition): Promise<void> {
  const rows = await tx.insert(seriennummern)
    .values(p.seriennummern.map(sn => ({ mandantId, artikelId: p.artikelId, seriennummer: sn, status: 'verfuegbar', wareneingangId })))
    .onConflictDoUpdate({
      target: [seriennummern.artikelId, seriennummern.seriennummer],
      set: { wareneingangId }, setWhere: isNull(seriennummern.wareneingangId),
    }).returning({ sn: seriennummern.seriennummer })
  if (rows.length !== p.seriennummern.length) {
    const da = new Set(rows.map(r => r.sn))
    const doppelt = p.seriennummern.filter(sn => !da.has(sn))
    throw new LagerError(409, `Seriennummer ${doppelt.join(', ')} für „${p.bezeichnung}" ist schon mit einem anderen Wareneingang erfasst`)
  }
}

const rechnungsfelder = (i: WareneingangUpdate) => ({
  ...(i.rechnungsnummer     !== undefined ? { rechnungsnummer: i.rechnungsnummer || null } : {}),
  ...(i.rechnungsdatum      !== undefined ? { rechnungsdatum: i.rechnungsdatum } : {}),
  ...(i.rechnungsbetragCent !== undefined ? { rechnungsbetragCent: i.rechnungsbetragCent } : {}),
  ...(i.faelligAm           !== undefined ? { faelligAm: i.faelligAm } : {}),
  ...(i.bezahltAm           !== undefined ? { bezahltAm: i.bezahltAm } : {}),
  ...(i.notiz               !== undefined ? { notiz: i.notiz || null } : {}),
})

async function sperre(tx: DbOrTx, mandantId: string, id: string): Promise<Zeile> {
  const [w] = await tx.select().from(wareneingaenge)
    .where(and(eq(wareneingaenge.id, id), eq(wareneingaenge.mandantId, mandantId))).for('update').limit(1)
  if (!w) throw new LagerError(404, 'Wareneingang nicht gefunden')
  if (w.storniertAm) throw new LagerError(409, 'Dieser Wareneingang ist storniert')
  return w
}

/** Rechnungsdaten ergänzen, als bezahlt vermerken oder die Zahlung zurücknehmen */
export async function aktualisiereWareneingang(db: Db, mandantId: string, id: string, input: WareneingangUpdate): Promise<Wareneingang> {
  return db.transaction(async (tx) => {
    const w = await sperre(tx, mandantId, id)
    if (input.rechnungsnummer) await pruefeRechnungsnummer(tx, mandantId, w.lieferantId, input.rechnungsnummer, id)
    await tx.update(wareneingaenge).set({ ...rechnungsfelder(input), updatedAt: new Date() }).where(eq(wareneingaenge.id, id))
    return hole(tx, mandantId, id)
  })
}

/** Falsch erfasst: Ware und Seriennummern wieder aus dem Lager nehmen. Der Eingang bleibt mit seiner Nummer sichtbar. */
export async function storniereWareneingang(db: Db, mandantId: string, id: string): Promise<Wareneingang> {
  return db.transaction(async (tx) => {
    const w = await sperre(tx, mandantId, id)
    const serien = await tx.select({ id: seriennummern.id, sn: seriennummern.seriennummer, status: seriennummern.status, erfasst: seriennummern.createdAt })
      .from(seriennummern).where(and(eq(seriennummern.mandantId, mandantId), eq(seriennummern.wareneingangId, id))).for('update')
    // Vor dem Eingang schon verkaufte Nummern wurden nur zugeordnet; sie bleiben und verlieren bloß die Herkunft
    const nurZugeordnet = serien.filter(s => s.erfasst < w.createdAt)
    const eigene        = serien.filter(s => s.erfasst >= w.createdAt)
    const weg = eigene.filter(s => s.status !== 'verfuegbar')
    if (weg.length > 0) {
      throw new LagerError(409, `Seriennummer ${weg.map(s => s.sn).join(', ')} ist schon verkauft oder ausgebucht, der Wareneingang lässt sich nicht mehr stornieren`)
    }
    if (nurZugeordnet.length > 0) {
      await tx.update(seriennummern).set({ wareneingangId: null }).where(inArray(seriennummern.id, nurZugeordnet.map(s => s.id)))
    }
    if (eigene.length > 0) await tx.delete(seriennummern).where(inArray(seriennummern.id, eigene.map(s => s.id)))

    const buchungen = await tx.update(lagerbuchungen).set({ storniertAm: new Date() })
      .where(and(eq(lagerbuchungen.wareneingangId, id), isNull(lagerbuchungen.storniertAm))).returning()
    for (const b of buchungen) if (b.artikelId) await aendereBestand(tx, mandantId, b.artikelId, -b.menge)
    await tx.update(wareneingaenge).set({ storniertAm: new Date(), updatedAt: new Date() }).where(eq(wareneingaenge.id, id))
    return hole(tx, mandantId, id)
  })
}
