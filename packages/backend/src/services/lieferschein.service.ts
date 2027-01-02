import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import { belegsumme, formatBelegnummer, istNettobeleg, mitPreisbasis } from '@kassa/shared'
import type {
  DatumAenderung,
  RechnungsdatumAendern,
  AngebotPosition,
  LiferscheinInhalt,
  LiferscheinInput,
  LiferscheinResponse,
  LiferscheinStatus,
  LiferscheinUpdate,
  KundeSnapshot,
  OffenerPostenStatus,
  SammelrechnungInput,
  SammelrechnungKorrektur,
  SammelrechnungResponse,
  Zahlungseingang,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import {
  angebote,
  artikel,
  kassen,
  kunden,
  kundenauftraege,
  lieferscheine,
  mandanten,
  offenePosten,
  sammelrechnungen,
  seriennummern,
  wartungsvertraege,
} from '../db/schema.js'

import { aktualisiereLieferstand, AuftragError, lieferPositionen, sperreAuftrag } from './auftrag.service.js'
import { bereitePositionenVor, bucheLieferungAb, bucheLieferungZurueck, ladeBelegvorgaben, naechsteBelegnummer } from './auftragsbeleg.service.js'
import type { DbOrTx } from './bestandteil.service.js'
import { ladeKundeSnapshot } from './kunde.service.js'
import { erstelleOffenerPosten } from './offenerPosten.service.js'
import { wienJetzt } from './auto-abschluss.service.js'
import { pruefeRechnungsdatum, RechnungsdatumWarnung, zeitpunktZuTag } from './rechnungsdatum.service.js'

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
  auftragNummer:         number | null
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
    ...(row.auftragId             && { auftragId:             row.auftragId }),
    ...(row.auftragNummer != null && { auftragNummer:         row.auftragNummer }),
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
  auftragId:             lieferscheine.auftragId,
  auftragNummer:         kundenauftraege.nummer,
  lagerGebucht:          lieferscheine.lagerGebucht,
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

function lsBasis(db: DbOrTx) {
  return db
    .select(lsSpalten)
    .from(lieferscheine)
    .leftJoin(angebote,          eq(lieferscheine.angebotId, angebote.id))
    .leftJoin(kundenauftraege,   eq(lieferscheine.auftragId, kundenauftraege.id))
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
  db:        DbOrTx,
  id:        string,
  mandantId: string,
): Promise<LiferscheinResponse> {
  const [row] = await lsBasis(db)
    .where(and(eq(lieferscheine.id, id), eq(lieferscheine.mandantId, mandantId)))
    .limit(1)
  if (!row) throw new LiferscheinError(404, 'Lieferschein nicht gefunden')
  return toDto(row)
}

interface Quelle {
  kasseId:       string
  angebotId:     string | null
  auftragId:     string | null
  kundeId:       string | null
  kundeSnapshot: unknown
  /** Alle Positionen der Quelle; Menge 0 = wird diesmal nicht geliefert */
  positionen:    AngebotPosition[]
}

/** Woraus entsteht der Lieferschein: Angebot, Auftrag (Rest oder Teilmengen) oder direkte Eingabe */
async function ladeQuelle(tx: DbOrTx, mandantId: string, input: LiferscheinInput): Promise<Quelle> {
  if (input.angebotId) {
    const [a] = await tx.select().from(angebote)
      .where(and(eq(angebote.id, input.angebotId), eq(angebote.mandantId, mandantId))).for('update').limit(1)
    if (!a) throw new LiferscheinError(404, 'Angebot nicht gefunden')
    // Gibt es schon einen Auftrag, muss die Lieferung dort laufen — sonst stimmt sein Lieferstand nicht
    const [auftrag] = await tx.select({ nummer: kundenauftraege.nummer }).from(kundenauftraege)
      .where(and(eq(kundenauftraege.angebotId, a.id), ne(kundenauftraege.status, 'storniert'))).limit(1)
    if (auftrag) {
      throw new LiferscheinError(409, `Aus diesem Angebot ist Auftrag ${formatBelegnummer('auftrag', auftrag.nummer)} geworden. Bitte den Auftrag liefern`)
    }
    return { kasseId: a.kasseId, angebotId: a.id, auftragId: null, kundeId: a.kundeId, kundeSnapshot: a.kundeSnapshot, positionen: a.positionen as AngebotPosition[] }
  }
  if (input.auftragId) {
    try {
      const auftrag = await sperreAuftrag(tx, input.auftragId, mandantId)
      const { row } = auftrag
      return {
        kasseId: row.kasseId, angebotId: row.angebotId, auftragId: row.id, kundeId: row.kundeId, kundeSnapshot: row.kundeSnapshot,
        positionen: lieferPositionen(auftrag, input.mengen),
      }
    } catch (err) {
      if (err instanceof AuftragError) throw new LiferscheinError(err.httpStatus, err.message)
      throw err
    }
  }
  const [k] = await tx.select({ id: kassen.id }).from(kassen)
    .where(and(eq(kassen.id, input.kasseId!), eq(kassen.mandantId, mandantId))).limit(1)
  if (!k) throw new LiferscheinError(404, 'Kasse nicht gefunden')
  let kunde: KundeSnapshot
  try { kunde = await ladeKundeSnapshot(tx as Db, input.kundeId!, mandantId) }
  catch { throw new LiferscheinError(404, 'Kunde nicht gefunden') }
  return { kasseId: k.id, angebotId: null, auftragId: null, kundeId: input.kundeId!, kundeSnapshot: kunde, positionen: input.positionen! }
}

/**
 * Prüft die Seriennummern-Zuweisungen und setzt sie auf die Positionen. Mit `erfassen` werden Nummern, die es für den
 * Artikel noch nicht gibt, gleich angelegt (beim Liefern eingetippt statt im Wareneingang); eine bereits verkaufte
 * Nummer wird immer abgelehnt. `ohneSeriennummer` erlaubt bewusst weniger Nummern als Stück.
 */
async function weiseSeriennummernZu(
  tx: DbOrTx, mandantId: string, positionen: AngebotPosition[],
  input: Pick<LiferscheinInput, 'serialZuweisungen' | 'seriennummernErfassen'>,
): Promise<void> {
  const vergeben = new Set<string>()
  for (const z of input.serialZuweisungen ?? []) {
    const pos = positionen[z.positionIndex]
    if (!pos)           throw new LiferscheinError(400, 'Ungültiger Positions-Index')
    if (!pos.artikelId) throw new LiferscheinError(400, `Position „${pos.bezeichnung}" hat keinen Artikel-Bezug für Seriennummern`)
    const stueck = Math.round(pos.menge)
    const ohne   = stueck - z.seriennummern.length
    if (ohne < 0 || (ohne > 0 && !z.ohneSeriennummer)) {
      throw new LiferscheinError(400, `Für „${pos.bezeichnung}" müssen genau ${stueck} Seriennummern gewählt werden`)
    }
    for (const sn of z.seriennummern) {
      const schluessel = `${pos.artikelId}\n${sn}`
      if (vergeben.has(schluessel)) throw new LiferscheinError(400, `Seriennummer „${sn}" ist doppelt angegeben`)
      vergeben.add(schluessel)
    }
    if (ohne > 0) pos.ohneSeriennummer = ohne
    if (z.seriennummern.length === 0) continue

    if (input.seriennummernErfassen) {
      const zuLang = z.seriennummern.find(sn => sn.length > 100)
      if (zuLang) throw new LiferscheinError(400, `Seriennummer „${zuLang.slice(0, 30)}…" ist zu lang (höchstens 100 Zeichen)`)
      const [a] = await tx.select({ aktiv: artikel.seriennummernAktiv }).from(artikel)
        .where(and(eq(artikel.id, pos.artikelId), eq(artikel.mandantId, mandantId))).limit(1)
      if (!a?.aktiv) throw new LiferscheinError(400, `Für „${pos.bezeichnung}" ist die Seriennummern-Verwaltung nicht aktiv`)
      await tx.insert(seriennummern)
        .values(z.seriennummern.map(sn => ({ mandantId, artikelId: pos.artikelId!, seriennummer: sn, status: 'verfuegbar' as const })))
        .onConflictDoNothing()
    }

    const frei = await tx
      .select({ sn: seriennummern.seriennummer })
      .from(seriennummern)
      .where(and(
        eq(seriennummern.mandantId, mandantId),
        eq(seriennummern.artikelId, pos.artikelId),
        inArray(seriennummern.seriennummer, z.seriennummern),
        eq(seriennummern.status, 'verfuegbar'),
      ))
      .for('update')
    if (frei.length !== z.seriennummern.length) {
      const da = new Set(frei.map(f => f.sn))
      const fehlend = z.seriennummern.filter(sn => !da.has(sn))
      throw new LiferscheinError(409, `Seriennummer ${fehlend.join(', ')} für „${pos.bezeichnung}" ist nicht mehr verfügbar`)
    }
    pos.seriennummern = z.seriennummern
  }

  // Führt der Artikel Seriennummern, MUSS der Lieferschein sie tragen (Aufdruck auf Lieferschein und Rechnung)
  const geliefert  = positionen.filter(p => p.menge > 0 && p.artikelId)
  const artikelIds = [...new Set(geliefert.map(p => p.artikelId!))]
  if (artikelIds.length === 0) return
  const serialArtikel = await tx
    .select({ id: artikel.id })
    .from(artikel)
    .where(and(eq(artikel.mandantId, mandantId), inArray(artikel.id, artikelIds), eq(artikel.seriennummernAktiv, true)))
  const serialIds = new Set(serialArtikel.map(a => a.id))
  for (const pos of geliefert) {
    if (!serialIds.has(pos.artikelId!)) continue
    if (!Number.isInteger(pos.menge)) throw new LiferscheinError(400, `„${pos.bezeichnung}" führt Seriennummern und lässt sich nur in ganzen Stück liefern`)
    if (!pos.seriennummern?.length && !pos.ohneSeriennummer) {
      throw new LiferscheinError(400,
        `Für „${pos.bezeichnung}" müssen Seriennummern gewählt oder ausdrücklich weggelassen werden — bitte den Lieferschein auf der Seite „Angebote" oder „Aufträge" erstellen`)
    }
  }
}

/** Gewählte Seriennummern als verkauft markieren und mit dem Lieferschein verknüpfen */
async function verkaufeSeriennummern(tx: DbOrTx, mandantId: string, lieferscheinId: string, positionen: AngebotPosition[]): Promise<void> {
  for (const pos of positionen) {
    if (!pos.seriennummern?.length) continue
    await tx.update(seriennummern)
      .set({ status: 'verkauft', verkauftAm: new Date(), lieferscheinId })
      .where(and(
        eq(seriennummern.mandantId, mandantId),
        eq(seriennummern.artikelId, pos.artikelId!),
        inArray(seriennummern.seriennummer, pos.seriennummern),
        eq(seriennummern.status, 'verfuegbar'),
      ))
  }
}

async function gibSeriennummernFrei(tx: DbOrTx, mandantId: string, lieferscheinId: string): Promise<void> {
  await tx.update(seriennummern)
    .set({ status: 'verfuegbar', verkauftAm: null, lieferscheinId: null })
    .where(and(eq(seriennummern.mandantId, mandantId), eq(seriennummern.lieferscheinId, lieferscheinId)))
}

export async function erstelleLiferschein(
  db:        Db,
  mandantId: string,
  input:     LiferscheinInput,
): Promise<LiferscheinResponse> {
  return db.transaction(async (tx) => {
    const { netto, format } = await ladeBelegvorgaben(tx, mandantId)
    const quelle     = await ladeQuelle(tx, mandantId, input)
    const bezug      = quelle.positionen.map(p => p.auftragPos)
    const alle       = (await bereitePositionenVor(tx, mandantId, quelle.positionen, netto))
      .map((p, i): AngebotPosition => (bezug[i] !== undefined && quelle.auftragId ? { ...p, auftragPos: bezug[i] } : p))
    await weiseSeriennummernZu(tx, mandantId, alle, input)
    const positionen = alle.filter(p => p.menge > 0)
    if (positionen.length === 0) throw new LiferscheinError(400, 'Es gibt nichts zu liefern: Alle Mengen sind 0 oder schon geliefert')

    const [row] = await tx
      .insert(lieferscheine)
      .values({
        mandantId,
        kasseId:      quelle.kasseId,
        angebotId:    quelle.angebotId,
        auftragId:    quelle.auftragId,
        nummer:       await naechsteBelegnummer(tx, mandantId, 'lieferschein', format),
        positionen,
        lagerGebucht: true,
        ...(input.notiz          ? { notiz:         input.notiz }          : {}),
        ...(quelle.kundeId       ? { kundeId:       quelle.kundeId }       : {}),
        ...(quelle.kundeSnapshot ? { kundeSnapshot: quelle.kundeSnapshot } : {}),
      })
      .returning({ id: lieferscheine.id })
    if (!row) throw new LiferscheinError(500, 'Lieferschein konnte nicht erstellt werden')

    await verkaufeSeriennummern(tx, mandantId, row.id, positionen)
    await bucheLieferungAb(tx, mandantId, positionen)
    if (quelle.auftragId) await aktualisiereLieferstand(tx, quelle.auftragId)
    return holeLiferschein(tx, row.id, mandantId)
  })
}

/**
 * Storno eines offenen Lieferscheins: Er bleibt mit seiner Nummer erhalten, die Seriennummern sind wieder frei, die Ware
 * ist wieder im Lager und der Auftrag wieder offen. Verrechnete Lieferscheine brauchen zuerst das Storno der Rechnung.
 */
export async function storniereLiferschein(db: Db, mandantId: string, id: string): Promise<LiferscheinResponse> {
  return db.transaction(async (tx) => {
    const [ls] = await tx.select().from(lieferscheine)
      .where(and(eq(lieferscheine.id, id), eq(lieferscheine.mandantId, mandantId))).for('update').limit(1)
    if (!ls) throw new LiferscheinError(404, 'Lieferschein nicht gefunden')
    if (ls.status === 'storniert') throw new LiferscheinError(409, 'Dieser Lieferschein ist bereits storniert')
    if (ls.status !== 'offen')     throw new LiferscheinError(409, 'Dieser Lieferschein ist schon verrechnet. Bitte zuerst die Rechnung stornieren')
    if (ls.wartungsvertragId)      throw new LiferscheinError(409, 'Wartungslieferscheine lassen sich nicht stornieren, sie gehören zum Vertrag')

    await tx.update(lieferscheine).set({ status: 'storniert', lagerGebucht: false, updatedAt: new Date() }).where(eq(lieferscheine.id, id))
    await gibSeriennummernFrei(tx, mandantId, id)
    if (ls.lagerGebucht) await bucheLieferungZurueck(tx, mandantId, ls.positionen as AngebotPosition[])
    if (ls.auftragId)    await aktualisiereLieferstand(tx, ls.auftragId)
    return holeLiferschein(tx, id, mandantId)
  })
}

/** Stornierte Rechnungen zeigen ihre Lieferscheine: vor deren Änderung festhalten, was verrechnet war */
async function friereStornierteRechnungenEin(tx: DbOrTx, mandantId: string, lieferscheinId: string): Promise<void> {
  const rechnungen = await tx.select().from(sammelrechnungen).where(and(
    eq(sammelrechnungen.mandantId, mandantId), sql`${sammelrechnungen.lieferscheinIds} ? ${lieferscheinId}`,
    isNotNull(sammelrechnungen.storniertAm), isNull(sammelrechnungen.lieferscheineSnapshot),
  )).for('update')
  for (const sr of rechnungen) {
    const rows = await lsBasis(tx).where(and(eq(lieferscheine.mandantId, mandantId), inArray(lieferscheine.id, sr.lieferscheinIds as string[])))
    await tx.update(sammelrechnungen).set({ lieferscheineSnapshot: rows.map(toDto) }).where(eq(sammelrechnungen.id, sr.id))
  }
}

/**
 * Inhalt eines noch nicht verrechneten Lieferscheins ersetzen. Lager, Seriennummern und Lieferstand des Auftrags gehen
 * mit: erst alles zurück, dann neu gebucht. Mehr als bestellt ist hier erlaubt — geliefert ist, was geliefert wurde.
 */
async function ersetzeInhalt(tx: DbOrTx, mandantId: string, id: string, inhalt: LiferscheinInhalt): Promise<void> {
  const [ls] = await tx.select().from(lieferscheine)
    .where(and(eq(lieferscheine.id, id), eq(lieferscheine.mandantId, mandantId))).for('update').limit(1)
  if (!ls) throw new LiferscheinError(404, 'Lieferschein nicht gefunden')
  if (ls.status === 'storniert') throw new LiferscheinError(409, 'Dieser Lieferschein ist storniert')
  const [verrechnet] = await tx.select({ nummer: sammelrechnungen.nummer }).from(sammelrechnungen).where(and(
    eq(sammelrechnungen.mandantId, mandantId), sql`${sammelrechnungen.lieferscheinIds} ? ${id}`, isNull(sammelrechnungen.storniertAm),
  )).limit(1)
  if (verrechnet) {
    throw new LiferscheinError(409, `Dieser Lieferschein ist mit Rechnung ${formatBelegnummer('rechnung', verrechnet.nummer)} verrechnet. Bitte die Rechnung korrigieren`)
  }
  if (ls.status !== 'offen') throw new LiferscheinError(409, 'Dieser Lieferschein ist abgeschlossen')

  const alt = ls.positionen as AngebotPosition[]
  // Auftragsbezug nur für Positionen, die ihn auf diesem Lieferschein schon hatten und denselben Artikel liefern
  const bezug = (p: AngebotPosition) =>
    p.auftragPos !== undefined && alt.some(a => a.auftragPos === p.auftragPos && a.artikelId === p.artikelId) ? { auftragPos: p.auftragPos } : {}
  const neu = (await bereitePositionenVor(tx, mandantId, inhalt.positionen, istNettobeleg(alt)))
    .map((p, i): AngebotPosition => ({ ...p, ...bezug(inhalt.positionen[i]!) }))

  await friereStornierteRechnungenEin(tx, mandantId, id)
  await gibSeriennummernFrei(tx, mandantId, id)
  if (ls.lagerGebucht) await bucheLieferungZurueck(tx, mandantId, alt)
  await weiseSeriennummernZu(tx, mandantId, neu, inhalt)
  await verkaufeSeriennummern(tx, mandantId, id, neu)
  if (ls.lagerGebucht) await bucheLieferungAb(tx, mandantId, neu)
  await tx.update(lieferscheine).set({ positionen: neu, updatedAt: new Date() }).where(eq(lieferscheine.id, id))
  if (ls.auftragId) await aktualisiereLieferstand(tx, ls.auftragId)
}

export async function aktualisiereLiferschein(
  db:        Db,
  id:        string,
  mandantId: string,
  input:     LiferscheinUpdate,
): Promise<LiferscheinResponse> {
  const { inhalt } = input
  if (inhalt) {
    return db.transaction(async (tx) => {
      await ersetzeInhalt(tx, mandantId, id, inhalt)
      if (input.notiz !== undefined) await tx.update(lieferscheine).set({ notiz: input.notiz || null }).where(eq(lieferscheine.id, id))
      return holeLiferschein(tx, id, mandantId)
    })
  }
  const [row] = await db
    .update(lieferscheine)
    .set({
      ...(input.status !== undefined && { status:    input.status }),
      ...(input.notiz  !== undefined && { notiz:     input.notiz || null }),
      updatedAt: new Date(),
    })
    .where(and(eq(lieferscheine.id, id), eq(lieferscheine.mandantId, mandantId), ne(lieferscheine.status, 'storniert')))
    .returning()

  if (!row) {
    await holeLiferschein(db, id, mandantId)   // 404, wenn es ihn gar nicht gibt
    throw new LiferscheinError(409, 'Dieser Lieferschein ist storniert')
  }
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

  // Eine Rechnung zeigt nur eine Preisbasis: Stammen einzelne Lieferscheine noch aus der Zeit vor der Umstellung auf
  // Nettopreise, rechnen sie ab jetzt ebenfalls netto.
  const gelesen       = new Map(rows.map(r => [r.id, JSON.stringify(r.positionen)]))
  const positionenVon = (r: (typeof rows)[number]) => r.positionen as AngebotPosition[]
  const alleNetto     = rows.every(r => istNettobeleg(positionenVon(r)))
  const umzustellen   = !alleNetto && rows.some(r => positionenVon(r).some(p => p.einzelpreisNettoCent !== undefined))
    ? rows.filter(r => !istNettobeleg(positionenVon(r))) : []
  for (const r of umzustellen) r.positionen = positionenVon(r).map(p => mitPreisbasis(p, true))

  const gesamtbetragCent = belegsumme(rows.flatMap(positionenVon))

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
      .returning({ id: lieferscheine.id, positionen: lieferscheine.positionen })
    if (eingeloest.length !== rows.length)
      throw new LiferscheinError(409, 'Die Lieferscheine wurden inzwischen schon verrechnet')
    // Zwischen Lesen und Einlösen korrigiert? Dann stimmte die Summe nicht mehr
    if (eingeloest.some(l => JSON.stringify(l.positionen) !== gelesen.get(l.id)))
      throw new LiferscheinError(409, 'Ein Lieferschein wurde gerade geändert. Bitte noch einmal versuchen')

    for (const r of umzustellen) {
      await friereStornierteRechnungenEin(tx, mandantId, r.id)
      await tx.update(lieferscheine).set({ positionen: r.positionen }).where(eq(lieferscheine.id, r.id))
    }

    const { format } = await ladeBelegvorgaben(tx, mandantId)
    // Ein abweichendes Datum bestimmt auch das Jahr der Nummer: Im Jänner für Dezember verrechnet, gehört sie ins alte Jahr
    const datum      = input.datum ? zeitpunktZuTag(input.datum) : undefined
    const nummer     = await naechsteBelegnummer(tx, mandantId, 'rechnung', format, datum)
    if (input.datum && !input.trotzdem) {
      const warnungen = await pruefeRechnungsdatum(tx, mandantId, nummer, input.datum)
      if (warnungen.length > 0) throw new RechnungsdatumWarnung(warnungen)
    }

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
        ...(datum ? { datum } : {}),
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
      const srNr = formatBelegnummer('rechnung', nummer)
      const posten = await erstelleOffenerPosten(tx, mandantId, {
        kundeId,
        betragCent: gesamtbetragCent,
        notiz: zusatz.postenNotiz ? `Sammelrechnung ${srNr} – ${zusatz.postenNotiz}` : `Rechnung ${srNr}`,
      }, neu.id)
      // Offene Posten und Mahnung zeigen das Rechnungsdatum
      if (datum) await tx.update(offenePosten).set({ datum }).where(eq(offenePosten.id, posten.id))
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
  const ids       = (row.lieferscheinIds as string[]) ?? []
  const verrechnet = row.lieferscheineSnapshot as LiferscheinResponse[] | null
    ?? (ids.length === 0 ? [] : (await lsBasis(db)
      .where(and(eq(lieferscheine.mandantId, mandantId), inArray(lieferscheine.id, ids)))).map(toDto))

  const [op] = await db.select({
    id: offenePosten.id, status: offenePosten.status, betrag: offenePosten.betragCent, bezahlt: offenePosten.bezahltCent, zahlungen: offenePosten.zahlungen,
  }).from(offenePosten).where(eq(offenePosten.sammelrechnungId, row.id)).limit(1)

  return {
    id:               row.id,
    nummer:           row.nummer,
    datum:            row.datum.toISOString(),
    ...(op && {
      zahlung: {
        postenId: op.id, status: op.status as OffenerPostenStatus, restCent: Math.max(0, op.betrag - op.bezahlt),
        zahlungen: op.zahlungen as Zahlungseingang[],
      },
    }),
    ...(row.kundeSnapshot ? { kunde: row.kundeSnapshot as KundeSnapshot } : {}),
    lieferscheine:    [...verrechnet].sort((a, b) => a.nummer - b.nummer),
    gesamtbetragCent: row.gesamtbetragCent,
    ...((row.datumAenderungen as DatumAenderung[]).length > 0 && { datumAenderungen: row.datumAenderungen as DatumAenderung[] }),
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
  /** Ware kommt zurück: die Lieferscheine gleich mitstornieren */
  lieferscheineStornieren = false,
): Promise<SammelrechnungResponse> {
  await db.transaction(async (tx) => {
    const [sr] = await tx.select().from(sammelrechnungen)
      .where(and(eq(sammelrechnungen.id, id), eq(sammelrechnungen.mandantId, mandantId)))
      .for('update').limit(1)
    if (!sr) throw new LiferscheinError(404, 'Sammelrechnung nicht gefunden')
    if (sr.storniertAm) throw new LiferscheinError(409, 'Diese Rechnung ist bereits storniert')

    const [op] = await tx.select().from(offenePosten).where(eq(offenePosten.sammelrechnungId, id)).limit(1)
    if (op && op.bezahltCent > 0) {
      throw new LiferscheinError(409, 'Zu dieser Rechnung ist eine Zahlung erfasst. Bitte zuerst die Zahlung bei der Rechnung zurücknehmen')
    }
    if (op) await tx.delete(offenePosten).where(eq(offenePosten.id, op.id))

    // Die Stornorechnung bekommt ihre eigene, lückenlose Nummer
    const { format }   = await ladeBelegvorgaben(tx, mandantId)
    const stornoNummer = await naechsteBelegnummer(tx, mandantId, 'storno', format)
    await tx.update(sammelrechnungen)
      .set({ storniertAm: new Date(), stornoGrund: grund || null, stornoNummer })
      .where(eq(sammelrechnungen.id, id))

    const ids = (sr.lieferscheinIds as string[]) ?? []
    if (ids.length > 0) {
      await tx.update(lieferscheine)
        .set({ status: 'offen', manuellVerrechnen: true, updatedAt: new Date() })
        .where(and(eq(lieferscheine.mandantId, mandantId), inArray(lieferscheine.id, ids)))
    }
    if (lieferscheineStornieren) {
      const zugehoerig = await tx.select({ id: lieferscheine.id }).from(lieferscheine).where(and(
        eq(lieferscheine.mandantId, mandantId), inArray(lieferscheine.id, ids), isNull(lieferscheine.wartungsvertragId),
      )).orderBy(lieferscheine.nummer)
      for (const l of zugehoerig) await storniereLiferschein(tx as unknown as Db, mandantId, l.id)
    }
  })
  return holeSammelrechnung(db, id, mandantId)
}

/**
 * Rechnung korrigieren: Die alte wird storniert und bleibt unverändert erhalten, die Lieferscheine bekommen den neuen
 * Inhalt und daraus entsteht eine neue Rechnung. Alles oder nichts, damit nie eine stornierte ohne Nachfolger bleibt.
 */
export async function korrigiereSammelrechnung(
  db: Db, mandantId: string, id: string, input: SammelrechnungKorrektur,
): Promise<{ alt: SammelrechnungResponse; neu: SammelrechnungResponse }> {
  const neuId = await db.transaction(async (t) => {
    const tx  = t as unknown as Db
    const alt = await holeSammelrechnung(tx, id, mandantId)
    const ids = new Set(alt.lieferscheine.map(l => l.id))
    if (input.lieferscheine.some(l => !ids.has(l.id))) throw new LiferscheinError(400, 'Dieser Lieferschein gehört nicht zur Rechnung')
    await storniereSammelrechnung(tx, mandantId, id, input.grund || 'Korrektur')
    for (const l of input.lieferscheine) await ersetzeInhalt(tx, mandantId, l.id, l)
    const neu = await erstelleSammelrechnung(tx, mandantId, { lieferscheinIds: [...ids] }, {
      postenNotiz: `Korrektur von ${formatBelegnummer('rechnung', alt.nummer)}`,
      ...(alt.wartungsvertragId ? { wartungsvertragId: alt.wartungsvertragId } : {}),
      ...(alt.wartungsvertragId && alt.emailEmpfaenger ? { emailEmpfaenger: alt.emailEmpfaenger } : {}),
    })
    return neu.id
  })
  return { alt: await holeSammelrechnung(db, id, mandantId), neu: await holeSammelrechnung(db, neuId, mandantId) }
}

/** Rechnungsdatum nachträglich ändern. Die Nummer bleibt; wer, wann, alt und neu stehen danach bei der Rechnung. */
export async function aendereRechnungsdatum(
  db: Db, mandantId: string, id: string, input: RechnungsdatumAendern, benutzer: string,
): Promise<{ sr: SammelrechnungResponse; alt: string | null }> {
  const alt = await db.transaction(async (tx) => {
    const [sr] = await tx.select().from(sammelrechnungen)
      .where(and(eq(sammelrechnungen.id, id), eq(sammelrechnungen.mandantId, mandantId))).for('update').limit(1)
    if (!sr) throw new LiferscheinError(404, 'Sammelrechnung nicht gefunden')
    if (sr.storniertAm) throw new LiferscheinError(409, 'Diese Rechnung ist storniert')
    const bisher = wienJetzt(sr.datum).datum
    if (bisher === input.datum) return null

    if (!input.trotzdem) {
      const warnungen = await pruefeRechnungsdatum(tx, mandantId, sr.nummer, input.datum, sr)
      if (warnungen.length > 0) throw new RechnungsdatumWarnung(warnungen)
    }
    const datum    = zeitpunktZuTag(input.datum)
    const eintrag: DatumAenderung = { am: new Date().toISOString(), von: benutzer, alt: bisher, neu: input.datum }
    await tx.update(sammelrechnungen)
      .set({ datum, datumAenderungen: [...(sr.datumAenderungen as DatumAenderung[]), eintrag] }).where(eq(sammelrechnungen.id, id))
    await tx.update(offenePosten).set({ datum, updatedAt: new Date() }).where(eq(offenePosten.sammelrechnungId, id))
    return bisher
  })
  return { sr: await holeSammelrechnung(db, id, mandantId), alt }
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
    .orderBy(desc(sammelrechnungen.datum), desc(sammelrechnungen.nummer))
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
