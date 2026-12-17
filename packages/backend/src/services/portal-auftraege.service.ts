/**
 * Aufträge vom Serviceportal abholen, prüfen, ausführen und das Ergebnis zurückmelden.
 *
 * - STANDARD AUS: nur mit PORTAL_AUFTRAEGE_AKTIV=true, PORTAL_URL, PORTAL_TOKEN und PORTAL_AUFTRAG_OEFFENTLICH
 * - die Box ruft von sich aus nach außen (HTTPS GET), es wird kein Port geöffnet
 * - jeder Auftrag wird vor der Ausführung geprüft (Signatur, diese Box, gültig, bekannte Art — siehe portal-auftrag-pruefung.ts)
 * - jeder Auftrag läuft höchstens einmal; was schon erledigt ist, wird nur noch zurückgemeldet
 * - zurück ans Portal gehen nur Zahlen und feste Sätze (AuftragErgebnisSchema), nie Namen oder Preise der Box; beim
 *   Netzscan (nur mit PORTAL_NETZSCAN_AKTIV=true) zusätzlich die gefundenen Geräte im LAN
 * - jede Entscheidung steht im Audit-Log
 */

import { eq } from 'drizzle-orm'
import { AuftragAbholungSchema, AuftragErgebnisSchema, type AuftragErgebnis } from '@kassa/shared'
import type { Db } from '../db/client.js'
import type { Config } from '../config.js'
import { portalAuftraegeErledigt } from '../db/schema.js'
import { logAudit } from './audit.service.js'
import { fuehreAuftragAus, type ZugangsOptionen } from './portal-auftrag-ausfuehrung.js'
import type { BelegServiceDeps } from './beleg.service.js'
import type { RksvOptionen } from './portal-rksv-ausfuehrung.js'
import type { ScanOptionen } from './netzscan/netzscan.service.js'
import { pruefeAuftrag, type RohAuftrag } from './portal-auftrag-pruefung.js'
import { portalAktiv } from './portal-melder.service.js'

type Logger = {
  info:  (msg: string) => void
  warn?: (obj: unknown, msg: string) => void
  error: (obj: unknown, msg: string) => void
}

export type AuftraegeConfig = Pick<Config, 'PORTAL_URL' | 'PORTAL_TOKEN' | 'PORTAL_AUFTRAEGE_AKTIV' | 'PORTAL_AUFTRAG_OEFFENTLICH'>
  & Partial<Pick<Config, 'PORTAL_NETZSCAN_AKTIV' | 'PORTAL_BENUTZER_AKTIV' | 'GERAETE_FREIGABE' | 'JWT_SECRET'
    | 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM' | 'CORS_ORIGIN' | 'PORTAL_RKSV_AKTIV' | 'DEP_BACKUP_DIR'>>

const TIMEOUT_MS = 30_000

export function auftraegeAktiv(config: AuftraegeConfig): boolean {
  return portalAktiv(config) && config.PORTAL_AUFTRAEGE_AKTIV && !!config.PORTAL_AUFTRAG_OEFFENTLICH
}

export interface AbrufErgebnis {
  /** Neu bearbeitete Aufträge (ausgeführt oder abgelehnt) */
  bearbeitet: number
  /** Davon erfolgreich ausgeführt */
  angewendet: number
  /** Nur noch erneut zurückgemeldet (waren schon erledigt) */
  nachgemeldet: number
}

export interface AbrufOptionen {
  fetchFn?: typeof fetch
  jetzt?:   () => Date
  /** Für Tests: Werkzeuge und Zeitgrenzen des Netzscans */
  scan?:    ScanOptionen
  /** Für Sonderbelege (Signatureinheit der Kassen) */
  belegDeps?: BelegServiceDeps
  /** Für Tests: Druck ersetzen */
  drucken?:   RksvOptionen['drucken']
}

export async function holeUndFuehreAus(db: Db, config: AuftraegeConfig, log?: Logger, opt: AbrufOptionen = {}): Promise<AbrufErgebnis> {
  const erg: AbrufErgebnis = { bearbeitet: 0, angewendet: 0, nachgemeldet: 0 }
  if (!auftraegeAktiv(config)) return erg
  const fetchFn = opt.fetchFn ?? fetch
  const jetzt = opt.jetzt ?? (() => new Date())
  const kopf = { authorization: `Bearer ${config.PORTAL_TOKEN}`, 'user-agent': 'kassa-auftraege' }

  const res = await fetchFn(`${config.PORTAL_URL}/api/box/auftraege`, { method: 'GET', headers: kopf, signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`Das Portal antwortete mit HTTP ${res.status}`)
  const abholung = AuftragAbholungSchema.safeParse(await res.json())
  if (!abholung.success) throw new Error('Die Antwort des Portals hat keine bekannte Form')

  async function meldeZurueck(id: string, ergebnis: AuftragErgebnis): Promise<void> {
    try {
      const r = await fetchFn(`${config.PORTAL_URL}/api/box/auftraege/${id}/ergebnis`, {
        method: 'POST', headers: { ...kopf, 'content-type': 'application/json' },
        body: JSON.stringify(AuftragErgebnisSchema.parse(ergebnis)), signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      // 204 = angenommen; 404/409 = das Portal will das Ergebnis nicht (mehr) — nicht endlos wiederholen
      if (r.ok || r.status === 404 || r.status === 409) {
        await db.update(portalAuftraegeErledigt).set({ gemeldetAm: jetzt() }).where(eq(portalAuftraegeErledigt.auftragId, id))
      }
    } catch (err) {
      log?.warn?.({ err }, 'Ergebnis eines Portal-Auftrags konnte nicht gemeldet werden — nächster Versuch beim nächsten Abruf')
    }
  }

  for (const roh of abholung.data.auftraege) {
    const [erledigt] = await db.select().from(portalAuftraegeErledigt).where(eq(portalAuftraegeErledigt.auftragId, roh.id)).limit(1)
    if (erledigt) {
      // Schon bearbeitet: NICHT noch einmal ausführen, nur das Ergebnis erneut melden, falls es nicht ankam
      if (!erledigt.gemeldetAm) {
        await meldeZurueck(roh.id, {
          status: erledigt.status as AuftragErgebnis['status'], zusammenfassung: erledigt.zusammenfassung, zeilen: erledigt.zeilen,
          ...(erledigt.geraete ? { geraete: erledigt.geraete } : {}),
        })
        erg.nachgemeldet++
      }
      continue
    }

    const geprueft = pruefeAuftrag(roh as RohAuftrag, { oeffentlich: config.PORTAL_AUFTRAG_OEFFENTLICH!, token: config.PORTAL_TOKEN!, jetzt: jetzt() })
    let ergebnis: AuftragErgebnis
    let art = 'unbekannt'
    let mandantId: string | null = null
    if (!geprueft.ok) {
      ergebnis = { status: 'abgelehnt', zusammenfassung: geprueft.grund, zeilen: [] }
    } else {
      art = geprueft.auftrag.aktion.art
      mandantId = geprueft.auftrag.mandantId
      try {
        ergebnis = await fuehreAuftragAus(db, geprueft.auftrag, {
          netzscanAktiv: config.PORTAL_NETZSCAN_AKTIV === true,
          zugang: {
            aktiv:           config.PORTAL_BENUTZER_AKTIV === true && !!config.JWT_SECRET,
            geraeteFreigabe: config.GERAETE_FREIGABE === true,
            jwtSecret:       config.JWT_SECRET ?? '',
            mail: {
              SMTP_HOST: config.SMTP_HOST, SMTP_PORT: config.SMTP_PORT ?? 587, SMTP_USER: config.SMTP_USER,
              SMTP_PASS: config.SMTP_PASS, SMTP_FROM: config.SMTP_FROM, CORS_ORIGIN: config.CORS_ORIGIN ?? '',
            } as NonNullable<ZugangsOptionen['mail']>,
          },
          ...(opt.scan ? { scan: opt.scan } : {}),
          rksv: {
            aktiv:     config.PORTAL_RKSV_AKTIV !== false,
            archiv:    {
              DEP_BACKUP_DIR: config.DEP_BACKUP_DIR ?? './dep-backups', PORTAL_URL: config.PORTAL_URL, PORTAL_TOKEN: config.PORTAL_TOKEN,
              PORTAL_RKSV_AKTIV: config.PORTAL_RKSV_AKTIV !== false,
            },
            auftragId: roh.id,
            fetchFn,
            ...(opt.belegDeps ? { belegDeps: opt.belegDeps } : {}),
            ...(opt.drucken ? { drucken: opt.drucken } : {}),
          },
        })
      } catch (err) {
        log?.error({ err }, `Portal-Auftrag ${roh.id} fehlgeschlagen`)
        ergebnis = { status: 'fehlgeschlagen', zusammenfassung: 'Der Auftrag konnte nicht ausgeführt werden (Einzelheiten im Protokoll der Box).', zeilen: [] }
      }
    }

    await db.insert(portalAuftraegeErledigt).values({
      auftragId: roh.id, art, mandantId, status: ergebnis.status,
      zusammenfassung: ergebnis.zusammenfassung.slice(0, 500), zeilen: ergebnis.zeilen, geraete: ergebnis.geraete ?? null,
    }).onConflictDoNothing()
    await logAudit(db, {
      mandantId, aktion: ergebnis.status === 'angewendet' ? 'portal.auftrag_ausgefuehrt' : 'portal.auftrag_abgelehnt',
      // Beim Netzscan steht nur die Zusammenfassung (Anzahl) im Audit-Log, nicht die Geräteliste
      details: { auftragId: roh.id, art, status: ergebnis.status, zusammenfassung: ergebnis.zusammenfassung },
    })
    erg.bearbeitet++
    if (ergebnis.status === 'angewendet') erg.angewendet++
    await meldeZurueck(roh.id, ergebnis)
  }
  if (erg.bearbeitet > 0) log?.info(`Portal-Aufträge: ${erg.bearbeitet} bearbeitet, ${erg.angewendet} ausgeführt`)
  return erg
}
