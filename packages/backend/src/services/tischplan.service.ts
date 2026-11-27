import { eq, and, ne } from 'drizzle-orm'
import type {
  TischplanArt,
  TischplanBereich,
  TischplanBereichErstellen,
  TischplanBereichAktualisieren,
  TischplanElementErstellen,
  TischplanElementAktualisieren,
  TischplanUebernahme,
  TischplanLogo,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { mandantLogo, tischplanBereiche, tischplanElemente } from '../db/schema.js'
import { pruefeKasseGehoertZuMandant } from '../auth/scope.js'

type ElementZeile = typeof tischplanElemente.$inferSelect
type ElementAntwort = TischplanBereich['elemente'][number]

function zuElement(e: ElementZeile): ElementAntwort {
  return {
    id:          e.id,
    bereichId:   e.bereichId,
    bezeichnung: e.bezeichnung,
    art:         e.art as TischplanArt,
    form:        e.form as 'rechteck' | 'rund',
    farbe:       e.farbe as ElementAntwort['farbe'],
    x:           e.x,
    y:           e.y,
    breite:      e.breite,
    hoehe:       e.hoehe,
    onlineReservierbar: e.onlineReservierbar,
    plaetze:     e.plaetze,
  }
}

export class TischplanError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

export interface TischplanServiceDeps { db: Db }

// ---------------------------------------------------------------------------
// Bereiche
// ---------------------------------------------------------------------------

export async function listeBereiche(
  kasseId:   string,
  mandantId: string,
  deps:      TischplanServiceDeps,
): Promise<TischplanBereich[]> {
  const bereiche = await deps.db
    .select()
    .from(tischplanBereiche)
    .where(and(
      eq(tischplanBereiche.kasseId,   kasseId),
      eq(tischplanBereiche.mandantId, mandantId),
    ))
    .orderBy(tischplanBereiche.reihenfolge, tischplanBereiche.createdAt)

  const elemente = await deps.db
    .select()
    .from(tischplanElemente)
    .where(and(
      eq(tischplanElemente.kasseId,   kasseId),
      eq(tischplanElemente.mandantId, mandantId),
    ))

  return bereiche.map((b) => ({
    id:          b.id,
    kasseId:     b.kasseId,
    name:        b.name,
    reihenfolge: b.reihenfolge,
    elemente:    elemente
      .filter((e) => e.bereichId === b.id)
      .map(zuElement),
  }))
}

export async function erstelleBereich(
  input:     TischplanBereichErstellen,
  mandantId: string,
  deps:      TischplanServiceDeps,
): Promise<TischplanBereich> {
  // Der FK auf kassen.id kennt keinen Mandanten: eine fremde Kasse wurde klaglos
  // gespeichert, eine unbekannte scheiterte erst an ihm (500).
  if (!(await pruefeKasseGehoertZuMandant(deps.db, input.kasseId, mandantId)))
    throw new TischplanError(404, 'Kasse nicht gefunden')

  const rows = await deps.db
    .insert(tischplanBereiche)
    .values({ kasseId: input.kasseId, mandantId, name: input.name, reihenfolge: 0 })
    .returning()
  const bereich = rows[0]!

  return { id: bereich.id, kasseId: bereich.kasseId, name: bereich.name, reihenfolge: bereich.reihenfolge, elemente: [] }
}

export async function aktualisiereBereich(
  id:        string,
  mandantId: string,
  input:     TischplanBereichAktualisieren,
  deps:      TischplanServiceDeps,
): Promise<void> {
  const [existing] = await deps.db
    .select({ id: tischplanBereiche.id })
    .from(tischplanBereiche)
    .where(and(eq(tischplanBereiche.id, id), eq(tischplanBereiche.mandantId, mandantId)))
    .limit(1)

  if (!existing) throw new TischplanError(404, 'Bereich nicht gefunden')

  const patch = Object.fromEntries(
    Object.entries(input).filter(([, v]) => v !== undefined),
  )
  await deps.db
    .update(tischplanBereiche)
    .set(patch)
    .where(eq(tischplanBereiche.id, id))
}

export async function loescheBereich(
  id:        string,
  mandantId: string,
  deps:      TischplanServiceDeps,
): Promise<void> {
  const [existing] = await deps.db
    .select({ id: tischplanBereiche.id })
    .from(tischplanBereiche)
    .where(and(eq(tischplanBereiche.id, id), eq(tischplanBereiche.mandantId, mandantId)))
    .limit(1)

  if (!existing) throw new TischplanError(404, 'Bereich nicht gefunden')

  await deps.db.delete(tischplanBereiche).where(eq(tischplanBereiche.id, id))
}

// ---------------------------------------------------------------------------
// Elemente
// ---------------------------------------------------------------------------

export async function erstelleElement(
  input:     TischplanElementErstellen,
  mandantId: string,
  deps:      TischplanServiceDeps,
): Promise<ElementAntwort> {
  if (!(await pruefeKasseGehoertZuMandant(deps.db, input.kasseId, mandantId)))
    throw new TischplanError(404, 'Kasse nicht gefunden')

  // Bereich-Ownership prüfen — auch die Kasse: listeBereiche liest Bereiche und
  // Elemente über dieselbe kasseId, ein Element mit abweichender Kasse tauchte
  // in keinem Tischplan auf.
  const [bereich] = await deps.db
    .select({ id: tischplanBereiche.id })
    .from(tischplanBereiche)
    .where(and(
      eq(tischplanBereiche.id,        input.bereichId),
      eq(tischplanBereiche.mandantId, mandantId),
      eq(tischplanBereiche.kasseId,   input.kasseId),
    ))
    .limit(1)

  if (!bereich) throw new TischplanError(404, 'Bereich nicht gefunden')

  const elRows = await deps.db
    .insert(tischplanElemente)
    .values({
      kasseId:     input.kasseId,
      mandantId,
      bereichId:   input.bereichId,
      bezeichnung: input.bezeichnung,
      art:         input.art,
      form:        input.form,
      farbe:       input.farbe,
      x:           input.x,
      y:           input.y,
      breite:      input.breite,
      hoehe:       input.hoehe,
      onlineReservierbar: input.onlineReservierbar,
      plaetze:     input.plaetze,
    })
    .returning()
  return zuElement(elRows[0]!)
}

export async function aktualisiereElement(
  id:        string,
  mandantId: string,
  input:     TischplanElementAktualisieren,
  deps:      TischplanServiceDeps,
): Promise<void> {
  const [existing] = await deps.db
    .select({ id: tischplanElemente.id })
    .from(tischplanElemente)
    .where(and(eq(tischplanElemente.id, id), eq(tischplanElemente.mandantId, mandantId)))
    .limit(1)

  if (!existing) throw new TischplanError(404, 'Element nicht gefunden')

  const patch = Object.fromEntries(
    Object.entries(input).filter(([, v]) => v !== undefined),
  )
  await deps.db
    .update(tischplanElemente)
    .set(patch)
    .where(eq(tischplanElemente.id, id))
}

export async function loescheElement(
  id:        string,
  mandantId: string,
  deps:      TischplanServiceDeps,
): Promise<void> {
  const [existing] = await deps.db
    .select({ id: tischplanElemente.id })
    .from(tischplanElemente)
    .where(and(eq(tischplanElemente.id, id), eq(tischplanElemente.mandantId, mandantId)))
    .limit(1)

  if (!existing) throw new TischplanError(404, 'Element nicht gefunden')

  await deps.db.delete(tischplanElemente).where(eq(tischplanElemente.id, id))
}

// ---------------------------------------------------------------------------
// Übernahme aus dem Tischplan-Assistenten
// ---------------------------------------------------------------------------

/**
 * Legt einen ganzen Bereich samt Elementen in EINER Transaktion an — oder ersetzt die
 * Elemente eines bestehenden Bereichs. Halb übernommene Pläne (60 Einzel-POSTs, einer
 * scheitert) gibt es so nicht.
 *
 * Tischnummern müssen kassenweit eindeutig sein: Tabs finden ihren Tisch über die Nummer,
 * dieselbe Nummer in zwei Bereichen wäre mehrdeutig. Beim Ersetzen zählt der ersetzte
 * Bereich nicht mit.
 *
 * Achtung Ersetzen: Reservierungen, die an einem gelöschten Tisch hingen, verlieren die
 * Tischbindung (FK on delete set null) — das UI fragt deshalb vorher nach.
 */
export async function uebernehmeVorlage(
  input:     TischplanUebernahme,
  mandantId: string,
  deps:      TischplanServiceDeps,
): Promise<TischplanBereich> {
  if (!(await pruefeKasseGehoertZuMandant(deps.db, input.kasseId, mandantId)))
    throw new TischplanError(404, 'Kasse nicht gefunden')

  return deps.db.transaction(async (tx) => {
    let ersetzt: { id: string; reihenfolge: number } | undefined

    if (input.ersetzeBereichId) {
      ;[ersetzt] = await tx
        .select({ id: tischplanBereiche.id, reihenfolge: tischplanBereiche.reihenfolge })
        .from(tischplanBereiche)
        .where(and(
          eq(tischplanBereiche.id,        input.ersetzeBereichId),
          eq(tischplanBereiche.mandantId, mandantId),
          eq(tischplanBereiche.kasseId,   input.kasseId),
        ))
        .limit(1)
      if (!ersetzt) throw new TischplanError(404, 'Bereich nicht gefunden')
    }

    // Kollision mit Tischen ANDERER Bereiche derselben Kasse
    const andere = await tx
      .select({ bezeichnung: tischplanElemente.bezeichnung })
      .from(tischplanElemente)
      .where(and(
        eq(tischplanElemente.mandantId, mandantId),
        eq(tischplanElemente.kasseId,   input.kasseId),
        eq(tischplanElemente.art,       'tisch'),
        ...(ersetzt ? [ne(tischplanElemente.bereichId, ersetzt.id)] : []),
      ))
    const vorhanden = new Set(andere.map((e) => e.bezeichnung.trim().toLowerCase()))
    const doppelt = input.elemente
      .filter((e) => e.art === 'tisch' && vorhanden.has(e.bezeichnung.trim().toLowerCase()))
      .map((e) => e.bezeichnung)
    if (doppelt.length > 0) {
      const liste = doppelt.slice(0, 10).join(', ') + (doppelt.length > 10 ? ' …' : '')
      throw new TischplanError(409, `Tischnummer(n) gibt es schon in einem anderen Bereich: ${liste}`)
    }

    let bereich: { id: string; reihenfolge: number }
    if (ersetzt) {
      await tx.delete(tischplanElemente).where(eq(tischplanElemente.bereichId, ersetzt.id))
      await tx.update(tischplanBereiche).set({ name: input.name }).where(eq(tischplanBereiche.id, ersetzt.id))
      bereich = ersetzt
    } else {
      const [neu] = await tx
        .insert(tischplanBereiche)
        .values({ kasseId: input.kasseId, mandantId, name: input.name, reihenfolge: 0 })
        .returning({ id: tischplanBereiche.id, reihenfolge: tischplanBereiche.reihenfolge })
      bereich = neu!
    }

    const rows = await tx
      .insert(tischplanElemente)
      .values(input.elemente.map((e) => ({
        kasseId:     input.kasseId,
        mandantId,
        bereichId:   bereich.id,
        bezeichnung: e.bezeichnung,
        art:         e.art,
        form:        e.form,
        farbe:       e.farbe,
        x:           e.x,
        y:           e.y,
        breite:      e.breite,
        hoehe:       e.hoehe,
        onlineReservierbar: false,
        plaetze:     e.plaetze,
      })))
      .returning()

    return {
      id:          bereich.id,
      kasseId:     input.kasseId,
      name:        input.name,
      reihenfolge: bereich.reihenfolge,
      elemente:    rows.map(zuElement),
    }
  })
}

// ---------------------------------------------------------------------------
// Logo des Betriebs (gedruckter Tischplan)
// ---------------------------------------------------------------------------

export async function ladeLogo(mandantId: string, deps: TischplanServiceDeps): Promise<TischplanLogo | null> {
  const [l] = await deps.db
    .select({ daten: mandantLogo.daten, verhaeltnis: mandantLogo.verhaeltnis })
    .from(mandantLogo)
    .where(eq(mandantLogo.mandantId, mandantId))
    .limit(1)
  return l ?? null
}

export async function speichereLogo(mandantId: string, logo: TischplanLogo, deps: TischplanServiceDeps): Promise<void> {
  await deps.db
    .insert(mandantLogo)
    .values({ mandantId, daten: logo.daten, verhaeltnis: logo.verhaeltnis })
    .onConflictDoUpdate({
      target: mandantLogo.mandantId,
      set:    { daten: logo.daten, verhaeltnis: logo.verhaeltnis, updatedAt: new Date() },
    })
}

export async function loescheLogo(mandantId: string, deps: TischplanServiceDeps): Promise<void> {
  await deps.db.delete(mandantLogo).where(eq(mandantLogo.mandantId, mandantId))
}
