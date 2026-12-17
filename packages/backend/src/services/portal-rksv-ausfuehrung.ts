/**
 * RKSV-Aufträge vom Serviceportal (nur mit PORTAL_RKSV_AKTIV, Standard an):
 *
 *   sonderbeleg   Null-, Monats- oder Jahresbeleg an einer Kasse erstellen (mit ihrer Signatureinheit), auf Wunsch am
 *                 Bondrucker der Kasse drucken und ins Archiv legen (Ordner der Kasse + Portal, mit QR-Code).
 *   dep-export    DEP7 der Kasse auf der Box sichern (wie „DEP sichern" an der Kassa) und auf Wunsch gepackt ins Archiv
 *                 des Portals laden.
 *
 * Start- und Schlussbeleg gibt es hier bewusst nicht: Inbetrieb- und Außerbetriebnahme bleiben an der Kassa.
 */

import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { and, eq } from 'drizzle-orm'
import { istAusfallBeleg } from '@kassa/rksv'
import type { AuftragAktion, AuftragErgebnis, BelegResponse } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { kassen } from '../db/schema.js'
import { erstelleJahresbeleg, erstelleMonatsbeleg, erstelleNullbeleg, type BelegServiceDeps } from './beleg.service.js'
import { erstelleDepSicherung } from './dep-sicherung.service.js'
import { druckeBeleg } from './drucker.service.js'
import { archiviereBeleg, archiviereSonderbelege, rksvPortalAktiv, sha256Hex, type ArchivConfig } from './sonderbeleg-archiv.service.js'

const gzipAsync = promisify(gzip)
const UPLOAD_TIMEOUT_MS = 5 * 60_000

export interface RksvOptionen {
  /** PORTAL_RKSV_AKTIV */
  aktiv:      boolean
  belegDeps?: BelegServiceDeps
  archiv:     ArchivConfig
  auftragId:  string
  fetchFn?:   typeof fetch
  /** Für Tests: Druck ersetzen */
  drucken?:   (db: Db, belegId: string) => Promise<void>
}

type Ergebnis = AuftragErgebnis

const RKSV_AUS: Ergebnis = {
  status: 'abgelehnt',
  zusammenfassung: 'RKSV-Aufträge sind auf dieser Box ausgeschaltet (PORTAL_RKSV_AKTIV=false).',
  zeilen: [],
}

async function kasseZu(db: Db, mandantId: string, kassenId: string) {
  const [k] = await db.select({ id: kassen.id, status: kassen.status }).from(kassen)
    .where(and(eq(kassen.mandantId, mandantId), eq(kassen.kassenId, kassenId))).limit(1)
  return k ?? null
}

const wienText = (iso: string) => new Date(iso).toLocaleString('de-AT', {
  timeZone: 'Europe/Vienna', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
})

export async function sonderbelegAusfuehren(
  db: Db, mandantId: string, aktion: Extract<AuftragAktion, { art: 'sonderbeleg' }>, opt: RksvOptionen | undefined,
): Promise<Ergebnis> {
  if (!opt?.aktiv) return RKSV_AUS
  if (!opt.belegDeps) return { status: 'fehlgeschlagen', zusammenfassung: 'Die Box kann gerade keine Belege erstellen.', zeilen: [] }
  const kasse = await kasseZu(db, mandantId, aktion.kassenId)
  if (!kasse) return { status: 'abgelehnt', zusammenfassung: `Die Kasse ${aktion.kassenId} gibt es bei diesem Betrieb nicht.`, zeilen: [] }
  if (kasse.status !== 'aktiv') return { status: 'abgelehnt', zusammenfassung: `Die Kasse ${aktion.kassenId} ist außer Betrieb.`, zeilen: [] }

  let beleg: BelegResponse
  switch (aktion.beleg) {
    case 'Nullbeleg':   beleg = await erstelleNullbeleg({ kasseId: kasse.id }, opt.belegDeps); break
    case 'Monatsbeleg': beleg = await erstelleMonatsbeleg({ kasseId: kasse.id }, opt.belegDeps); break
    case 'Jahresbeleg': beleg = await erstelleJahresbeleg({ kasseId: kasse.id }, opt.belegDeps); break
  }

  const zeilen: string[] = []
  if (istAusfallBeleg(beleg.signaturwert)) zeilen.push('Achtung: Die Signatureinheit ist ausgefallen — der Beleg ist nicht signiert.')
  if (aktion.drucken) {
    try {
      await (opt.drucken ?? ((d, id) => druckeBeleg(d, id, { ignoreModus: true })))(db, beleg.id)
      zeilen.push('Am Bondrucker der Kasse gedruckt.')
    } catch (err) {
      zeilen.push(`Nicht gedruckt: ${(err instanceof Error ? err.message : 'Drucker nicht erreichbar').slice(0, 160)}`)
    }
  }
  if (aktion.beleg === 'Jahresbeleg') zeilen.push('Bitte mit der App „BMF Belegcheck" prüfen (QR-Code im Archiv).')

  await archiviereBeleg(db, opt.archiv, beleg.id, 'portal')
  if (rksvPortalAktiv(opt.archiv)) {
    try {
      await archiviereSonderbelege(db, opt.archiv, opt.fetchFn ? { fetchFn: opt.fetchFn } : {})
      zeilen.push('Im Archiv der Kasse (mit QR-Code).')
    } catch {
      zeilen.push('Das Archiv im Portal folgt, sobald das Portal erreichbar ist.')
    }
  }
  return {
    status: 'angewendet',
    zusammenfassung: `${aktion.beleg} Nr. ${beleg.belegNummer} an Kasse ${aktion.kassenId} erstellt (${wienText(beleg.belegDatum)}).`,
    zeilen,
  }
}

export async function depExportAusfuehren(
  db: Db, mandantId: string, aktion: Extract<AuftragAktion, { art: 'dep-export' }>, opt: RksvOptionen | undefined,
): Promise<Ergebnis> {
  if (!opt?.aktiv) return RKSV_AUS
  const kasse = await kasseZu(db, mandantId, aktion.kassenId)
  if (!kasse) return { status: 'abgelehnt', zusammenfassung: `Die Kasse ${aktion.kassenId} gibt es bei diesem Betrieb nicht.`, zeilen: [] }

  const s = await erstelleDepSicherung(db, kasse.id, mandantId, opt.archiv.DEP_BACKUP_DIR, false)
  const gesichert = `DEP auf der Box gesichert: ${s.anzahlBelege} Belege (${s.dateiname}).`
  if (!aktion.hochladen) return { status: 'angewendet', zusammenfassung: gesichert, zeilen: [] }
  if (!rksvPortalAktiv(opt.archiv)) {
    return { status: 'fehlgeschlagen', zusammenfassung: `${gesichert} Hochladen nicht möglich: Die Box ist nicht ans Portal angebunden.`, zeilen: [] }
  }

  const gepackt = await gzipAsync(await readFile(s.dateipfad))
  const name = `${s.dateiname}.gz`
  const r = await (opt.fetchFn ?? fetch)(`${opt.archiv.PORTAL_URL}/api/box/archiv/dep`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${opt.archiv.PORTAL_TOKEN}`, 'user-agent': 'kassa-archiv', 'content-type': 'application/gzip',
      'x-mandant-id': mandantId, 'x-kassen-id': encodeURIComponent(aktion.kassenId), 'x-auftrag-id': opt.auftragId,
      'x-dateiname': name.replace(/[^A-Za-z0-9._-]/g, '_'), 'x-anzahl-belege': String(s.anzahlBelege), 'x-sha256': sha256Hex(gepackt),
    },
    body: gepackt, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  })
  if (!r.ok) {
    return { status: 'fehlgeschlagen', zusammenfassung: `${gesichert} Hochladen ins Portal fehlgeschlagen (HTTP ${r.status}).`, zeilen: [] }
  }
  const mb = (gepackt.length / 1024 / 1024).toFixed(gepackt.length < 1024 * 1024 ? 2 : 1)
  return {
    status: 'angewendet',
    zusammenfassung: `DEP-Export der Kasse ${aktion.kassenId}: ${s.anzahlBelege} Belege, im Archiv des Portals (${mb} MB gepackt).`,
    zeilen: ['Die Sicherung liegt zusätzlich auf der Box.'],
  }
}
