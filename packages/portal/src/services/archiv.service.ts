/**
 * Archiv je Kasse: Sonderbelege und DEP-Exporte, die die Boxen hochladen.
 *
 * - Sonderbelege (mit PDF und QR-Inhalt) bleiben dauerhaft; je Box und Beleg genau ein Eintrag (eine Wiederholung der
 *   Box ändert nichts).
 * - DEP-Exporte kommen nur auf einen Auftrag dieser Box hin und bleiben DEP_EXPORT_AUFBEWAHRUNG_TAGE; danach räumt das
 *   Portal sie beim nächsten Hochladen bzw. beim Auflisten weg.
 */

import { createHash } from 'node:crypto'
import { and, desc, eq, isNotNull, lt, type SQL } from 'drizzle-orm'
import { DEP_EXPORT_AUFBEWAHRUNG_TAGE, type ArchivBeleg, type ArchivDepKopf, type ArchivEintrag } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { portalArchiv, portalAuftraege } from '../db/schema.js'
import { PortalFehler } from '../fehler.js'
import type { BoxKontext } from './meldung.service.js'

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')

const ohneInhalt = {
  id: portalArchiv.id, boxId: portalArchiv.boxId, mandantId: portalArchiv.mandantId, kassenId: portalArchiv.kassenId,
  art: portalArchiv.art, belegNummer: portalArchiv.belegNummer, zeitpunkt: portalArchiv.zeitpunkt,
  maschinenlesbarerCode: portalArchiv.maschinenlesbarerCode, signaturAusgefallen: portalArchiv.signaturAusgefallen,
  quelle: portalArchiv.quelle, anzahlBelege: portalArchiv.anzahlBelege, dateiname: portalArchiv.dateiname,
  groesse: portalArchiv.groesse, aufbewahrenBis: portalArchiv.aufbewahrenBis, erstelltAm: portalArchiv.erstelltAm,
}

type Zeile = Pick<typeof portalArchiv.$inferSelect, keyof typeof ohneInhalt>

function alsEintrag(z: Zeile): ArchivEintrag {
  return {
    id: z.id, boxId: z.boxId, mandantId: z.mandantId, kassenId: z.kassenId, art: z.art as ArchivEintrag['art'],
    belegNummer: z.belegNummer, zeitpunkt: z.zeitpunkt.toISOString(), maschinenlesbarerCode: z.maschinenlesbarerCode,
    signaturAusgefallen: z.signaturAusgefallen, quelle: z.quelle as ArchivEintrag['quelle'], anzahlBelege: z.anzahlBelege,
    dateiname: z.dateiname, groesse: z.groesse, aufbewahrenBis: z.aufbewahrenBis?.toISOString() ?? null,
    erstelltAm: z.erstelltAm.toISOString(),
  }
}

/** Abgelaufene DEP-Exporte löschen */
export async function raeumeArchivAuf(db: Db, jetzt: Date): Promise<number> {
  const weg = await db.delete(portalArchiv)
    .where(and(isNotNull(portalArchiv.aufbewahrenBis), lt(portalArchiv.aufbewahrenBis, jetzt)))
    .returning({ id: portalArchiv.id })
  return weg.length
}

/** Sonderbeleg der Box annehmen. Schon vorhanden → nichts (die Box darf wiederholen). */
export async function nimmBelegAn(db: Db, box: BoxKontext, b: ArchivBeleg): Promise<void> {
  const pdf = Buffer.from(b.pdf, 'base64')
  if (pdf.subarray(0, 4).toString('latin1') !== '%PDF') throw new PortalFehler(400, 'Kein PDF')
  const datum = new Date(b.belegDatum)
  if (Number.isNaN(datum.getTime())) throw new PortalFehler(400, 'Ungültiges Belegdatum')
  const tag = datum.toLocaleDateString('en-CA', { timeZone: 'Europe/Vienna' })
  await db.insert(portalArchiv).values({
    boxId: box.boxId, mandantId: b.mandantId, kassenId: b.kassenId, art: b.belegTyp, belegId: b.belegId,
    belegNummer: b.belegNummer, zeitpunkt: datum, maschinenlesbarerCode: b.maschinenlesbarerCode,
    signaturAusgefallen: b.signaturAusgefallen, quelle: b.quelle,
    dateiname: `${b.kassenId.replace(/[^A-Za-z0-9._-]/g, '_')}_${tag}_${b.belegTyp}_Nr${b.belegNummer}.pdf`,
    mime: 'application/pdf', groesse: pdf.length, sha256: sha256(pdf), inhalt: pdf,
  }).onConflictDoNothing()
}

/** DEP-Export annehmen: nur zu einem DEP-Auftrag dieser Box, Prüfsumme muss stimmen. */
export async function nimmDepAn(db: Db, box: BoxKontext, kopf: ArchivDepKopf, inhalt: Buffer, jetzt: Date): Promise<string> {
  if (sha256(inhalt) !== kopf.sha256) throw new PortalFehler(400, 'Prüfsumme stimmt nicht')
  if (inhalt.length < 2 || inhalt[0] !== 0x1f || inhalt[1] !== 0x8b) throw new PortalFehler(400, 'Nicht gepackt (gzip erwartet)')
  const [auftrag] = await db.select({ art: portalAuftraege.art, mandantId: portalAuftraege.mandantId }).from(portalAuftraege)
    .where(and(eq(portalAuftraege.id, kopf.auftragId), eq(portalAuftraege.boxId, box.boxId))).limit(1)
  if (!auftrag || auftrag.art !== 'dep-export' || auftrag.mandantId !== kopf.mandantId) {
    throw new PortalFehler(404, 'Kein DEP-Auftrag für diese Box')
  }
  await raeumeArchivAuf(db, jetzt)
  const [neu] = await db.insert(portalArchiv).values({
    boxId: box.boxId, mandantId: kopf.mandantId, kassenId: kopf.kassenId, art: 'dep7', zeitpunkt: jetzt,
    auftragId: kopf.auftragId, anzahlBelege: kopf.anzahlBelege, dateiname: kopf.dateiname, mime: 'application/gzip',
    groesse: inhalt.length, sha256: kopf.sha256, inhalt,
    aufbewahrenBis: new Date(jetzt.getTime() + DEP_EXPORT_AUFBEWAHRUNG_TAGE * 86_400_000),
  }).returning({ id: portalArchiv.id })
  return neu!.id
}

export interface ArchivFilter {
  boxId:     string
  mandantId?: string
  kassenId?:  string
  limit?:     number
}

export async function listeArchiv(db: Db, f: ArchivFilter, jetzt: Date): Promise<ArchivEintrag[]> {
  await raeumeArchivAuf(db, jetzt)
  const bedingungen: SQL[] = [eq(portalArchiv.boxId, f.boxId)]
  if (f.mandantId) bedingungen.push(eq(portalArchiv.mandantId, f.mandantId))
  if (f.kassenId) bedingungen.push(eq(portalArchiv.kassenId, f.kassenId))
  const zeilen = await db.select(ohneInhalt).from(portalArchiv).where(and(...bedingungen))
    .orderBy(desc(portalArchiv.zeitpunkt)).limit(Math.min(f.limit ?? 200, 500))
  return zeilen.map(alsEintrag)
}

export async function ladeArchivDatei(db: Db, id: string): Promise<{ dateiname: string; mime: string; inhalt: Buffer }> {
  const [z] = await db.select({ dateiname: portalArchiv.dateiname, mime: portalArchiv.mime, inhalt: portalArchiv.inhalt })
    .from(portalArchiv).where(eq(portalArchiv.id, id)).limit(1)
  if (!z) throw new PortalFehler(404, 'Nicht im Archiv')
  return z
}
