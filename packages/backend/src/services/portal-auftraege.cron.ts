import type { Db } from '../db/client.js'
import type { Config } from '../config.js'
import type { BelegServiceDeps } from './beleg.service.js'
import { auftraegeAktiv, holeUndFuehreAus } from './portal-auftraege.service.js'

type Logger = {
  info:  (msg: string) => void
  warn?: (obj: unknown, msg: string) => void
  error: (obj: unknown, msg: string) => void
}

let aktiverCron: ReturnType<typeof setInterval> | null = null

/**
 * Holt im eingestellten Takt (Standard 30 s — ein Geräte-Code aus dem Portal soll nicht lange warten) Aufträge vom Serviceportal ab. Ohne PORTAL_AUFTRAEGE_AKTIV, PORTAL_URL,
 * PORTAL_TOKEN und PORTAL_AUFTRAG_OEFFENTLICH startet nichts. Der Abruf überlappt nie mit sich selbst.
 */
export function starteAuftraegeCron(db: Db, config: Config, log: Logger, belegDeps?: BelegServiceDeps): () => void {
  if (aktiverCron) {
    clearInterval(aktiverCron)
    aktiverCron = null
  }
  if (!auftraegeAktiv(config)) return () => undefined

  let laeuft = false
  let fehlerInFolge = 0
  async function abruf(): Promise<void> {
    if (laeuft) return
    laeuft = true
    try {
      await holeUndFuehreAus(db, config, log, belegDeps ? { belegDeps } : {})
      fehlerInFolge = 0
    } catch (err) {
      fehlerInFolge += 1
      // Ein Portal-Ausfall soll das Log nicht fluten
      if (fehlerInFolge === 3 || fehlerInFolge % 60 === 0) log.error({ err }, `Portal-Aufträge: Abruf fehlgeschlagen (${fehlerInFolge}× in Folge)`)
    } finally {
      laeuft = false
    }
  }

  log.info(`Portal-Aufträge aktiv (Abruf alle ${config.PORTAL_AUFTRAEGE_INTERVALL_SEKUNDEN} s) — nur signierte Aufträge für diese Box`)
  // Nicht sofort beim Start: erst soll die Kassa vollständig laufen
  aktiverCron = setInterval(() => void abruf(), config.PORTAL_AUFTRAEGE_INTERVALL_SEKUNDEN * 1000)

  return () => {
    if (aktiverCron) {
      clearInterval(aktiverCron)
      aktiverCron = null
    }
  }
}
