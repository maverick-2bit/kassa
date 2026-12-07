/**
 * Aufträge an die Boxen: Vorlagen verwalten, Aufträge anlegen und signieren, den Boxen ausliefern, Ergebnisse annehmen.
 *
 * Ein Auftrag ist ein Text (JSON eines PortalAuftrag), den das Portal mit seinem privaten Schlüssel signiert. Die Box
 * prüft die Signatur, die Bindung an ihr Token, die Gültigkeit und die Art — das Portal ist nur der Briefträger.
 *
 * Lebenslauf: offen → abgeholt → angewendet | fehlgeschlagen | abgelehnt, oder abgelaufen (nie ausgeführt).
 * Nur ein noch nicht abgeholter Auftrag lässt sich zurücknehmen — danach kann die Box ihn schon ausführen.
 */

import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import {
  layoutGroesse, leseScanBereiche,
  type AuftragAnlegen, type AuftragAktion, type AuftragArt, type AuftragEintrag, type AuftragErgebnis,
  type AuftragStatus, type AuftragZiel, type PortalAuftrag, type PortalMeldung, type Vorlage, type VorlageAnlegen,
  AUFTRAG_SCHEMA,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { portalAuftraege, portalBetriebe, portalBoxen, portalVorlagen } from '../db/schema.js'
import { signiereAuftrag } from '../auth/auftrag-signatur.js'
import { PortalFehler } from '../fehler.js'
import type { BoxKontext } from './meldung.service.js'

/** Wie viele nicht erledigte Aufträge eine Box höchstens haben darf (verhindert, dass sich Berge anstauen). */
export const MAX_OFFENE_AUFTRAEGE = 20
/** Ein abgeholter, nicht gemeldeter Auftrag wird nach so langer Zeit erneut ausgeliefert (die Box führt ihn nur einmal aus). */
export const ERNEUT_AUSLIEFERN_NACH_MINUTEN = 15
/** So viele Aufträge liefert ein Abruf höchstens aus. */
export const MAX_AUSLIEFERUNG = 10
/** Anzeige: so viele der neuesten Aufträge. */
export const MAX_ANGEZEIGTE_AUFTRAEGE = 100

export interface AuftragEinstellungen {
  /** Privater Signaturschlüssel; leer = Aufträge lassen sich nicht anlegen */
  schluessel:     string
  gueltigStunden: number
}

// ---------------------------------------------------------------------------
// Vorlagen
// ---------------------------------------------------------------------------

function zuVorlage(z: typeof portalVorlagen.$inferSelect): Vorlage {
  return {
    id: z.id, name: z.name, beschreibung: z.beschreibung, gruppen: z.gruppen, artikel: z.artikel,
    erstelltAm: z.createdAt.toISOString(),
  }
}

export async function listeVorlagen(db: Db): Promise<Vorlage[]> {
  const zeilen = await db.select().from(portalVorlagen).orderBy(portalVorlagen.name)
  return zeilen.map(zuVorlage)
}

export async function legeVorlageAn(db: Db, eingabe: VorlageAnlegen): Promise<Vorlage> {
  const groesse = layoutGroesse(eingabe.layout.gruppen)
  try {
    const [zeile] = await db.insert(portalVorlagen).values({
      name: eingabe.name, beschreibung: eingabe.beschreibung ?? null, layout: eingabe.layout,
      gruppen: groesse.gruppen, artikel: groesse.artikel,
    }).returning()
    if (!zeile) throw new Error('Vorlage nicht angelegt')
    return zuVorlage(zeile)
  } catch (err) {
    if (istEindeutigkeitsFehler(err)) throw new PortalFehler(409, 'Es gibt schon eine Vorlage mit diesem Namen.', 'name_vergeben')
    throw err
  }
}

export async function loescheVorlage(db: Db, id: string): Promise<void> {
  const geloescht = await db.delete(portalVorlagen).where(eq(portalVorlagen.id, id)).returning({ id: portalVorlagen.id })
  if (geloescht.length === 0) throw new PortalFehler(404, 'Vorlage nicht gefunden')
}

function istEindeutigkeitsFehler(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } }
  return e?.code === '23505' || e?.cause?.code === '23505'
}

// ---------------------------------------------------------------------------
// Ziele: welche Betriebe (Mandanten) auf welchen Boxen gibt es — aus der letzten Meldung der Box
// ---------------------------------------------------------------------------

export async function listeZiele(db: Db): Promise<AuftragZiel[]> {
  const boxen = await db
    .select({ boxId: portalBoxen.id, boxName: portalBoxen.name, betriebName: portalBetriebe.name, meldung: portalBoxen.meldung })
    .from(portalBoxen)
    .innerJoin(portalBetriebe, eq(portalBetriebe.id, portalBoxen.betriebId))
    .where(and(eq(portalBoxen.aktiv, true), eq(portalBetriebe.aktiv, true)))
    .orderBy(portalBetriebe.name, portalBoxen.name)
  const ziele: AuftragZiel[] = []
  for (const b of boxen) {
    for (const m of b.meldung?.betriebe ?? []) {
      ziele.push({
        boxId: b.boxId, boxName: b.boxName, betriebName: b.betriebName,
        mandantId: m.id, mandantName: m.firmenname,
        kassen: m.kassen.map(k => ({ kassenId: k.kassenId, bezeichnung: k.bezeichnung })),
      })
    }
  }
  return ziele
}

// ---------------------------------------------------------------------------
// Aufträge anlegen
// ---------------------------------------------------------------------------

function titelFuer(aktion: AuftragAktion, vorlage?: Vorlage): string {
  switch (aktion.art) {
    case 'layout-anwenden':
      return vorlage ? `Layout „${vorlage.name}" (${vorlage.gruppen} Gruppen, ${vorlage.artikel} Artikel)` : 'Layout anwenden'
    case 'bonierdrucker-anlegen':
      return `Bonierdrucker anlegen: ${aktion.drucker.map(d => d.name).join(', ')}`.slice(0, 300)
    case 'kassen-benennen':
      return `Kassen benennen: ${aktion.kassen.map(k => `${k.kassenId} → ${k.bezeichnung}`).join(', ')}`.slice(0, 300)
    case 'netz-scannen':
      return aktion.bereiche.length === 0
        ? 'Netz nach Druckern durchsuchen: automatisch (Netze der bekannten Drucker)'
        : `Netz nach Druckern durchsuchen: ${aktion.bereiche.join(', ')}`.slice(0, 300)
  }
}

export async function legeAuftragAn(
  db: Db, einstellungen: AuftragEinstellungen, benutzer: string, eingabe: AuftragAnlegen, jetzt: Date,
): Promise<AuftragEintrag> {
  if (einstellungen.schluessel === '') {
    throw new PortalFehler(409, 'Auf dem Portal ist kein Signaturschlüssel eingerichtet (PORTAL_AUFTRAG_SCHLUESSEL). Ohne ihn lassen sich keine Aufträge anlegen.', 'kein_schluessel')
  }

  const [box] = await db
    .select({ id: portalBoxen.id, name: portalBoxen.name, tokenHash: portalBoxen.tokenHash, meldung: portalBoxen.meldung, betriebName: portalBetriebe.name })
    .from(portalBoxen)
    .innerJoin(portalBetriebe, eq(portalBetriebe.id, portalBoxen.betriebId))
    .where(and(eq(portalBoxen.id, eingabe.boxId), eq(portalBoxen.aktiv, true), eq(portalBetriebe.aktiv, true)))
    .limit(1)
  if (!box) throw new PortalFehler(404, 'Box nicht gefunden')

  const mandant = (box.meldung as PortalMeldung | null)?.betriebe.find(b => b.id === eingabe.mandantId)
  if (!mandant) {
    throw new PortalFehler(409, 'Diesen Betrieb kennt die Box (noch) nicht. Aufträge gehen nur an Betriebe, die die Box gemeldet hat.', 'betrieb_unbekannt')
  }

  const [{ offen } = { offen: 0 }] = await db
    .select({ offen: sql<number>`count(*)::int` })
    .from(portalAuftraege)
    .where(and(eq(portalAuftraege.boxId, box.id), inArray(portalAuftraege.status, ['offen', 'abgeholt']), sql`${portalAuftraege.gueltigBis} >= ${jetzt.toISOString()}::timestamptz`))
  if (offen >= MAX_OFFENE_AUFTRAEGE) {
    throw new PortalFehler(409, `Für diese Box warten schon ${offen} Aufträge. Erst abwarten, bis sie ausgeführt sind.`, 'zu_viele_offen')
  }

  let aktion: AuftragAktion
  let vorlage: Vorlage | undefined
  switch (eingabe.art) {
    case 'layout-anwenden': {
      const [zeile] = await db.select().from(portalVorlagen).where(eq(portalVorlagen.id, eingabe.vorlageId)).limit(1)
      if (!zeile) throw new PortalFehler(404, 'Vorlage nicht gefunden')
      vorlage = zuVorlage(zeile)
      aktion = { art: 'layout-anwenden', layout: zeile.layout }
      break
    }
    case 'bonierdrucker-anlegen':
      aktion = { art: 'bonierdrucker-anlegen', drucker: eingabe.drucker }
      break
    case 'kassen-benennen': {
      const unbekannt = eingabe.kassen.filter(k => !mandant.kassen.some(m => m.kassenId === k.kassenId)).map(k => k.kassenId)
      if (unbekannt.length > 0) {
        throw new PortalFehler(400, `Diese Kassen gibt es bei dem Betrieb nicht: ${unbekannt.join(', ')}. Neue Kassen legt dieser Weg nicht an.`, 'kasse_unbekannt')
      }
      aktion = { art: 'kassen-benennen', kassen: eingabe.kassen }
      break
    }
    case 'netz-scannen': {
      // Das Schema hat die Bereiche schon geprüft (privat, höchstens /24); hier nur vereinheitlichen und Doppelte streichen
      const gelesen = leseScanBereiche(eingabe.bereiche)
      if (!gelesen.ok) throw new PortalFehler(400, gelesen.fehler, 'bereich_ungueltig')
      aktion = { art: 'netz-scannen', bereiche: gelesen.bereiche.map(b => b.netz) }
      break
    }
  }

  const id = randomUUID()
  const gueltigBis = new Date(jetzt.getTime() + einstellungen.gueltigStunden * 3_600_000)
  const auftrag: PortalAuftrag = {
    schema: AUFTRAG_SCHEMA, id, boxTokenHash: box.tokenHash, mandantId: eingabe.mandantId,
    erstelltAm: jetzt.toISOString(), gueltigBis: gueltigBis.toISOString(), aktion,
  }
  const inhalt = JSON.stringify(auftrag)
  const signatur = signiereAuftrag(einstellungen.schluessel, inhalt)
  const titel = titelFuer(aktion, vorlage)

  const [zeile] = await db.insert(portalAuftraege).values({
    id, boxId: box.id, mandantId: eingabe.mandantId, art: aktion.art, titel, inhalt, signatur,
    erstelltAm: jetzt, erstelltVon: benutzer, gueltigBis,
  }).returning()
  if (!zeile) throw new Error('Auftrag nicht angelegt')
  return zuEintrag(zeile, { boxName: box.name, betriebName: box.betriebName, mandantName: mandant.firmenname })
}

// ---------------------------------------------------------------------------
// Anzeige
// ---------------------------------------------------------------------------

type AuftragZeile = typeof portalAuftraege.$inferSelect

function zuEintrag(z: AuftragZeile, namen: { boxName: string; betriebName: string; mandantName: string | null }): AuftragEintrag {
  return {
    id: z.id, boxId: z.boxId, boxName: namen.boxName, betriebName: namen.betriebName, mandantName: namen.mandantName,
    mandantId: z.mandantId, art: z.art as AuftragArt, titel: z.titel, status: z.status as AuftragStatus,
    erstelltAm: z.erstelltAm.toISOString(), gueltigBis: z.gueltigBis.toISOString(),
    abgeholtAm: z.abgeholtAm?.toISOString() ?? null, erledigtAm: z.erledigtAm?.toISOString() ?? null,
    zusammenfassung: z.ergebnis?.zusammenfassung ?? null, zeilen: z.ergebnis?.zeilen ?? [],
    geraete: z.ergebnis?.geraete ?? [],
  }
}

/** Nie ausgeführte Aufträge, deren Zeit um ist, als „abgelaufen" markieren. */
export async function markiereAbgelaufene(db: Db, jetzt: Date): Promise<void> {
  await db.update(portalAuftraege)
    .set({ status: 'abgelaufen', erledigtAm: jetzt })
    .where(and(inArray(portalAuftraege.status, ['offen', 'abgeholt']), lt(portalAuftraege.gueltigBis, jetzt)))
}

export async function listeAuftraege(db: Db, schluesselEingerichtet: boolean, jetzt: Date) {
  await markiereAbgelaufene(db, jetzt)
  const zeilen = await db
    .select({
      a: portalAuftraege, boxName: portalBoxen.name, betriebName: portalBetriebe.name, meldung: portalBoxen.meldung,
    })
    .from(portalAuftraege)
    .innerJoin(portalBoxen, eq(portalBoxen.id, portalAuftraege.boxId))
    .innerJoin(portalBetriebe, eq(portalBetriebe.id, portalBoxen.betriebId))
    .orderBy(desc(portalAuftraege.erstelltAm))
    .limit(MAX_ANGEZEIGTE_AUFTRAEGE)
  return {
    signaturEingerichtet: schluesselEingerichtet,
    auftraege: zeilen.map(z => zuEintrag(z.a, {
      boxName: z.boxName, betriebName: z.betriebName,
      mandantName: (z.meldung as PortalMeldung | null)?.betriebe.find(b => b.id === z.a.mandantId)?.firmenname ?? null,
    })),
  }
}

/** Zurücknehmen geht nur, solange keine Box den Auftrag abgeholt hat. */
export async function storniereAuftrag(db: Db, id: string, jetzt: Date): Promise<void> {
  const geaendert = await db.update(portalAuftraege)
    .set({ status: 'abgelaufen', gueltigBis: jetzt, erledigtAm: jetzt })
    .where(and(eq(portalAuftraege.id, id), eq(portalAuftraege.status, 'offen')))
    .returning({ id: portalAuftraege.id })
  if (geaendert.length > 0) return
  const [vorhanden] = await db.select({ status: portalAuftraege.status }).from(portalAuftraege).where(eq(portalAuftraege.id, id)).limit(1)
  if (!vorhanden) throw new PortalFehler(404, 'Auftrag nicht gefunden')
  throw new PortalFehler(409, 'Dieser Auftrag wurde schon von der Box abgeholt und lässt sich nicht mehr zurücknehmen.', 'schon_abgeholt')
}

// ---------------------------------------------------------------------------
// Box-Seite: abholen und Ergebnis melden
// ---------------------------------------------------------------------------

export async function holeAuftraegeFuerBox(db: Db, box: BoxKontext, jetzt: Date) {
  await markiereAbgelaufene(db, jetzt)
  const erneut = new Date(jetzt.getTime() - ERNEUT_AUSLIEFERN_NACH_MINUTEN * 60_000)
  const zeilen = await db
    .select({ id: portalAuftraege.id, inhalt: portalAuftraege.inhalt, signatur: portalAuftraege.signatur, status: portalAuftraege.status })
    .from(portalAuftraege)
    .where(and(
      eq(portalAuftraege.boxId, box.boxId),
      or(eq(portalAuftraege.status, 'offen'), and(eq(portalAuftraege.status, 'abgeholt'), lt(portalAuftraege.abgeholtAm, erneut))),
    ))
    .orderBy(portalAuftraege.erstelltAm)
    .limit(MAX_AUSLIEFERUNG)
  if (zeilen.length > 0) {
    await db.update(portalAuftraege)
      .set({ status: 'abgeholt', abgeholtAm: jetzt })
      .where(inArray(portalAuftraege.id, zeilen.map(z => z.id)))
  }
  return { auftraege: zeilen.map(z => ({ id: z.id, inhalt: z.inhalt, signatur: z.signatur })) }
}

export async function nimmErgebnisAn(db: Db, box: BoxKontext, id: string, ergebnis: AuftragErgebnis, jetzt: Date): Promise<void> {
  // Geräte (Adressen im LAN) gehören nur zum Netzscan — bei jeder anderen Art nimmt das Portal sie nicht an
  const [auftrag] = await db.select({ art: portalAuftraege.art }).from(portalAuftraege)
    .where(and(eq(portalAuftraege.id, id), eq(portalAuftraege.boxId, box.boxId))).limit(1)
  const { geraete, ...rest } = ergebnis
  const gespeichert: AuftragErgebnis = auftrag?.art === 'netz-scannen' && geraete ? { ...rest, geraete } : rest
  const geaendert = await db.update(portalAuftraege)
    .set({ status: ergebnis.status, erledigtAm: jetzt, ergebnis: gespeichert })
    .where(and(
      eq(portalAuftraege.id, id), eq(portalAuftraege.boxId, box.boxId),
      inArray(portalAuftraege.status, ['offen', 'abgeholt']), isNull(portalAuftraege.erledigtAm),
    ))
    .returning({ id: portalAuftraege.id })
  if (geaendert.length > 0) return
  const [vorhanden] = await db.select({ status: portalAuftraege.status }).from(portalAuftraege)
    .where(and(eq(portalAuftraege.id, id), eq(portalAuftraege.boxId, box.boxId))).limit(1)
  if (!vorhanden) throw new PortalFehler(404, 'Auftrag nicht gefunden')
  throw new PortalFehler(409, 'Zu diesem Auftrag gibt es schon ein Ergebnis.', 'schon_erledigt')
}
