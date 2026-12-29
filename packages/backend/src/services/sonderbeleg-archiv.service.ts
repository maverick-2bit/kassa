/**
 * Archiv der RKSV-Sonderbelege (Start-, Null-, Monats-, Jahres-, Schlussbeleg).
 *
 * Jeder Sonderbeleg wird genau einmal archiviert:
 *   1. als PDF (mit QR-Code) im Ordner der Kasse: DEP_BACKUP_DIR/sonderbelege/<Kassen-ID>/ — liegt damit neben den
 *      DEP-Sicherungen und geht mit ihnen in die Sicherung der Box,
 *   2. ans Serviceportal (Archiv je Kasse), wenn die Box angebunden ist und PORTAL_RKSV_AKTIV gilt. Klappt das nicht,
 *      versucht es die Box beim nächsten Durchlauf wieder.
 *
 * Auch Sonderbelege, die an der Kassa von Hand entstanden sind, landen hier (Quelle „kassa") — sonst hätte das Archiv
 * Lücken, sobald jemand einen Monatsbeleg selbst erstellt. Sonderbelege haben keine Positionen und keine Personendaten.
 */

import { istSteuernummer } from '@kassa/shared'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { istAusfallBeleg } from '@kassa/rksv'
import { ARCHIV_BELEG_TYPEN, ArchivBelegSchema, type ArchivBeleg, type ArchivBelegTyp } from '@kassa/shared'
import type { Db } from '../db/client.js'
import type { Config } from '../config.js'
import { belege, kassen, mandanten, sonderbelegArchiv } from '../db/schema.js'
import { portalAktiv } from './portal-melder.service.js'

export type ArchivQuelle = ArchivBeleg['quelle']

export type ArchivConfig = Pick<Config, 'DEP_BACKUP_DIR' | 'PORTAL_URL' | 'PORTAL_TOKEN'>
  & Partial<Pick<Config, 'PORTAL_RKSV_AKTIV'>>

type Logger = {
  info?: (msg: string) => void
  warn?: (obj: unknown, msg: string) => void
}

const TIMEOUT_MS = 30_000
/** So viele Belege je Durchlauf — beim ersten Start holt die Box ältere Sonderbelege in Etappen nach */
const STAPEL = 25

export function rksvPortalAktiv(config: Pick<ArchivConfig, 'PORTAL_URL' | 'PORTAL_TOKEN' | 'PORTAL_RKSV_AKTIV'>): boolean {
  return portalAktiv(config) && config.PORTAL_RKSV_AKTIV !== false
}

/** Ordner der Sonderbelege einer Kasse (Kassen-ID nur mit sicheren Zeichen) */
export function sonderbelegOrdner(depBackupDir: string, kassenId: string): string {
  return join(resolve(depBackupDir), 'sonderbelege', kassenId.replace(/[^A-Za-z0-9._-]/g, '_'))
}

interface BelegZeile {
  id:                   string
  mandantId:            string
  kasseId:              string
  kassenId:             string
  kassenBezeichnung:    string | null
  firmenname:           string
  uid:                  string
  belegNummer:          number
  belegDatum:           Date
  belegTyp:             string
  zertifikatSn:         string
  signaturwert:         string
  maschinenlesbareCode: string
}

function wienText(d: Date): string {
  return d.toLocaleString('de-AT', {
    timeZone: 'Europe/Vienna', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

function wienDatum(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'Europe/Vienna' })
}

/** PDF eines Sonderbelegs: Kopf, Belegdaten, QR-Code (maschinenlesbarer Code) und der Code als Text. */
export async function erzeugeSonderbelegPdf(b: BelegZeile): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 56, info: {
    Title: `${b.belegTyp} ${b.kassenId} Nr. ${b.belegNummer}`, Author: b.firmenname, Creator: 'Kassa',
  } })
  const teile: Buffer[] = []
  doc.on('data', (t: Buffer) => teile.push(t))
  const fertig = new Promise<Buffer>((res) => { doc.on('end', () => res(Buffer.concat(teile))) })

  const ausfall = istAusfallBeleg(b.signaturwert)
  doc.font('Helvetica-Bold').fontSize(18).text(b.belegTyp)
  doc.moveDown(0.3).font('Helvetica').fontSize(11).fillColor('#444444')
    .text(`${b.firmenname} · ${istSteuernummer(b.uid) ? 'Steuernummer' : 'UID'} ${b.uid}`)
  doc.moveDown(1).fillColor('#000000').fontSize(11)
  const zeile = (k: string, v: string) => {
    doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v)
  }
  zeile('Kasse', b.kassenBezeichnung ? `${b.kassenId} (${b.kassenBezeichnung})` : b.kassenId)
  zeile('Belegnummer', String(b.belegNummer))
  zeile('Datum', wienText(b.belegDatum))
  zeile('Betrag', '0,00 €')
  zeile('Zertifikat', b.zertifikatSn)
  if (ausfall) {
    doc.moveDown(0.6).font('Helvetica-Bold').fillColor('#9a3412')
      .text('Signatureinrichtung ausgefallen — dieser Beleg ist nicht signiert.')
      .fillColor('#000000').font('Helvetica')
  }
  if (b.belegTyp === 'Jahresbeleg' || b.belegTyp === 'Startbeleg') {
    doc.moveDown(0.6).font('Helvetica-Oblique').fontSize(10)
      .text('Prüfpflicht: diesen Beleg mit der App „BMF Belegcheck" prüfen (QR-Code scannen).')
      .font('Helvetica').fontSize(11)
  }

  doc.moveDown(1.2)
  const qr = await QRCode.toBuffer(b.maschinenlesbareCode, { type: 'png', errorCorrectionLevel: 'M', margin: 1, width: 600 })
  doc.image(qr, doc.x, doc.y, { width: 200 })
  doc.y += 210
  doc.font('Courier').fontSize(7).fillColor('#555555').text(b.maschinenlesbareCode, { width: 480 })
  doc.end()
  return fertig
}

async function ladeBelege(db: Db, ids: string[]): Promise<BelegZeile[]> {
  if (ids.length === 0) return []
  return db.select({
    id: belege.id, mandantId: belege.mandantId, kasseId: belege.kasseId,
    kassenId: kassen.kassenId, kassenBezeichnung: kassen.bezeichnung,
    firmenname: mandanten.firmenname, uid: mandanten.uid,
    belegNummer: belege.belegNummer, belegDatum: belege.belegDatum, belegTyp: belege.belegTyp,
    zertifikatSn: belege.zertifikatSn, signaturwert: belege.signaturwert, maschinenlesbareCode: belege.maschinenlesbareCode,
  }).from(belege)
    .innerJoin(kassen, eq(belege.kasseId, kassen.id))
    .innerJoin(mandanten, eq(belege.mandantId, mandanten.id))
    .where(inArray(belege.id, ids))
}

function dateiname(b: BelegZeile): string {
  return `${wienDatum(b.belegDatum)}_${b.belegTyp}_Nr${b.belegNummer}.pdf`
}

/**
 * Einen Sonderbeleg archivieren (PDF in den Ordner; noch nicht ans Portal). Schon archiviert → nichts. Mit `quelle`
 * vermerkt der Aufrufer, wie der Beleg entstand (Automatik, Portal); der Rundlauf nimmt sonst „kassa".
 */
export async function archiviereBeleg(db: Db, config: Pick<ArchivConfig, 'DEP_BACKUP_DIR'>, belegId: string, quelle: ArchivQuelle, log?: Logger): Promise<void> {
  const [b] = await ladeBelege(db, [belegId])
  if (!b || !(ARCHIV_BELEG_TYPEN as readonly string[]).includes(b.belegTyp)) return
  const [schon] = await db.select({ id: sonderbelegArchiv.belegId }).from(sonderbelegArchiv).where(eq(sonderbelegArchiv.belegId, belegId)).limit(1)
  if (schon) return

  let pfad: string | null = null
  try {
    const ordner = sonderbelegOrdner(config.DEP_BACKUP_DIR, b.kassenId)
    await mkdir(ordner, { recursive: true })
    pfad = join(ordner, dateiname(b))
    await writeFile(pfad, await erzeugeSonderbelegPdf(b))
  } catch (err) {
    // Der Beleg gilt trotzdem als archiviert (in der Datenbank steht er ohnehin); das Portal bekommt das PDF frisch erzeugt
    log?.warn?.({ err, belegId }, 'PDF des Sonderbelegs konnte nicht in den Ordner der Kasse geschrieben werden')
    pfad = null
  }
  await db.insert(sonderbelegArchiv).values({ belegId, mandantId: b.mandantId, kasseId: b.kasseId, quelle, dateiPfad: pfad })
    .onConflictDoNothing()
}

/** Einen archivierten Beleg ans Portal melden. true = angenommen (oder dauerhaft abgelehnt — nicht wiederholen). */
async function meldeAnPortal(db: Db, config: ArchivConfig, b: BelegZeile, quelle: ArchivQuelle, dateiPfad: string | null, fetchFn: typeof fetch): Promise<boolean> {
  let pdf: Buffer
  try {
    pdf = dateiPfad ? await readFile(dateiPfad) : await erzeugeSonderbelegPdf(b)
  } catch {
    pdf = await erzeugeSonderbelegPdf(b)
  }
  const body: ArchivBeleg = ArchivBelegSchema.parse({
    mandantId: b.mandantId, kassenId: b.kassenId, belegId: b.id,
    belegTyp: b.belegTyp as ArchivBelegTyp, belegNummer: b.belegNummer, belegDatum: b.belegDatum.toISOString(),
    maschinenlesbarerCode: b.maschinenlesbareCode, signaturAusgefallen: istAusfallBeleg(b.signaturwert),
    quelle, pdf: pdf.toString('base64'),
  })
  const r = await fetchFn(`${config.PORTAL_URL}/api/box/archiv/beleg`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.PORTAL_TOKEN}`, 'user-agent': 'kassa-archiv', 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  // 400 = das Portal kennt das Format nicht (älteres Portal) — dann nicht endlos wiederholen, aber auch nicht abhaken
  if (r.status === 400) return false
  if (!r.ok) throw new Error(`Das Portal antwortete mit HTTP ${r.status}`)
  await db.update(sonderbelegArchiv).set({ portalGemeldetAm: new Date() }).where(eq(sonderbelegArchiv.belegId, b.id))
  return true
}

export interface ArchivRundlauf {
  archiviert: number
  gemeldet:   number
}

/**
 * Rundlauf (im Minutentakt): noch nicht archivierte Sonderbelege archivieren, dann offene Meldungen ans Portal schicken.
 * Fehler beim Portal brechen den Rundlauf ab (nächste Minute wieder) — der Ordner ist davon unabhängig.
 */
export async function archiviereSonderbelege(
  db: Db, config: ArchivConfig, opt: { fetchFn?: typeof fetch; log?: Logger } = {},
): Promise<ArchivRundlauf> {
  const erg: ArchivRundlauf = { archiviert: 0, gemeldet: 0 }

  const offen = await db.select({ id: belege.id }).from(belege)
    .where(and(
      inArray(belege.belegTyp, [...ARCHIV_BELEG_TYPEN]),
      sql`NOT EXISTS (SELECT 1 FROM ${sonderbelegArchiv} WHERE ${sonderbelegArchiv.belegId} = ${belege.id})`,
    ))
    .orderBy(asc(belege.belegDatum)).limit(STAPEL)
  for (const o of offen) {
    await archiviereBeleg(db, config, o.id, 'kassa', opt.log)
    erg.archiviert++
  }

  if (!rksvPortalAktiv(config)) return erg
  const zuMelden = await db.select().from(sonderbelegArchiv)
    .where(isNull(sonderbelegArchiv.portalGemeldetAm)).orderBy(asc(sonderbelegArchiv.archiviertAm)).limit(STAPEL)
  const zeilen = new Map((await ladeBelege(db, zuMelden.map(z => z.belegId))).map(b => [b.id, b]))
  for (const z of zuMelden) {
    const b = zeilen.get(z.belegId)
    if (!b) continue
    if (await meldeAnPortal(db, config, b, z.quelle as ArchivQuelle, z.dateiPfad, opt.fetchFn ?? fetch)) erg.gemeldet++
    else break
  }
  return erg
}

/** Inhalt eines DEP-Exports packen und prüfen (für den Upload ins Portal) */
export function sha256Hex(daten: Buffer): string {
  return createHash('sha256').update(daten).digest('hex')
}
