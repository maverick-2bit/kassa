import type { Db } from '../db/client.js'
import type { Config } from '../config.js'
import type { BelegServiceDeps } from './beleg.service.js'
import { fuehreFaelligeMonatsbelegeDurch } from './monatsbeleg-auto.service.js'
import { archiviereSonderbelege } from './sonderbeleg-archiv.service.js'

type Logger = {
  info:  (msg: string) => void
  warn:  (obj: unknown, msg: string) => void
  error: (obj: unknown, msg: string) => void
}

let aktiverCron: ReturnType<typeof setInterval> | null = null

/**
 * Minutentakt: fällige Monats-/Jahresbelege erstellen (MONATSBELEG_AUTO), dann alle Sonderbelege archivieren (Ordner der
 * Kasse, Serviceportal). Der Sofort-Lauf beim Start holt einen verpassten Monatsbeleg nach.
 */
export function starteMonatsbelegCron(db: Db, belegDeps: BelegServiceDeps, config: Config, log: Logger): () => void {
  if (aktiverCron) {
    clearInterval(aktiverCron)
    aktiverCron = null
  }
  let laeuft = false

  async function lauf(): Promise<void> {
    if (laeuft) return
    laeuft = true
    try {
      if (config.MONATSBELEG_AUTO) await fuehreFaelligeMonatsbelegeDurch(db, belegDeps, config, new Date(), log)
    } catch (err) {
      log.error({ err }, 'Monatsbeleg-Automatik fehlgeschlagen')
    }
    try {
      await archiviereSonderbelege(db, config, { log })
    } catch (err) {
      log.warn({ err }, 'Archiv der Sonderbelege: Portal nicht erreichbar — nächster Versuch in einer Minute')
    } finally {
      laeuft = false
    }
  }

  void lauf()
  aktiverCron = setInterval(() => void lauf(), 60_000)

  return () => {
    if (aktiverCron) {
      clearInterval(aktiverCron)
      aktiverCron = null
    }
  }
}
