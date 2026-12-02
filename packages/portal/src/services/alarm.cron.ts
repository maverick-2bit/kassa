/**
 * Zeitplaner der Alarmprüfung.
 *
 * Läuft nie zweimal gleichzeitig (ein langsamer Mailserver darf Durchläufe nicht stapeln). Der erste Durchlauf kommt erst
 * nach einer Anlaufzeit: nach einem Neustart des Portals haben die Boxen sich noch nicht wieder gemeldet, und sonst
 * stünden alle als „offline" da und lösten gemeinsam Alarm aus.
 */

import { pruefeAlarme, type AlarmAbhaengigkeiten } from './alarm.service.js'

/** Anlaufzeit nach dem Start, bevor zum ersten Mal geprüft wird. */
export const ANLAUFZEIT_MS = 3 * 60_000

type Logger = NonNullable<AlarmAbhaengigkeiten['log']>

export function starteAlarmCron(dep: AlarmAbhaengigkeiten, intervallMs: number, anlaufMs: number = ANLAUFZEIT_MS, log?: Logger): () => void {
  let laeuft = false
  let beendet = false

  const durchlauf = async () => {
    if (laeuft || beendet) return
    laeuft = true
    try {
      const e = await pruefeAlarme(dep)
      if (e.ausgeloest + e.erinnert + e.entwarnt + e.zustellFehler > 0) {
        log?.info?.(`Alarme: ${e.ausgeloest} ausgelöst, ${e.erinnert} erinnert, ${e.entwarnt} entwarnt, ${e.zustellFehler} nicht zugestellt (${e.probleme} Probleme bestehen)`)
      }
    } catch (err) {
      log?.error({ err }, 'Alarmprüfung fehlgeschlagen')
    } finally {
      laeuft = false
    }
  }

  const start = setTimeout(() => {
    void durchlauf()
    timer = setInterval(() => { void durchlauf() }, intervallMs)
  }, anlaufMs)
  let timer: ReturnType<typeof setInterval> | null = null

  return () => {
    beendet = true
    clearTimeout(start)
    if (timer) clearInterval(timer)
  }
}
