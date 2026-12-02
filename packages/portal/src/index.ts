/**
 * Portal-Einstiegspunkt: Konfiguration laden, Migrationen einspielen, Server starten.
 */

import { loadConfig } from './config.js'
import { createDbWithPool } from './db/client.js'
import { runMigrations } from './db/migrate.js'
import { buildServer } from './server.js'
import { starteAlarmCron } from './services/alarm.cron.js'
import { baueKanaele } from './services/kanaele.js'

async function main(): Promise<void> {
  const config = loadConfig()

  console.info('Führe Datenbankmigrationen aus…')
  await runMigrations(config.DATABASE_URL)
  console.info('Migrationen abgeschlossen.')

  const { db, sql } = createDbWithPool(config.DATABASE_URL)
  const kanaele = baueKanaele(config)
  const server = await buildServer({ config, db, kanaele })

  // Alarme: erkennen, speichern, benachrichtigen (ohne eingerichteten Weg nur erkennen und in der Oberfläche zeigen)
  const stopAlarme = config.ALARME_AKTIV
    ? starteAlarmCron({
        db, kanaele, log: server.log,
        einstellungen: {
          regeln: {
            warnungNachMinuten: config.ALARM_WARNUNG_NACH_MINUTEN, erinnerungNachStunden: config.ALARM_ERINNERUNG_STUNDEN,
            behobenNachSekunden: config.ALARM_BEHOBEN_NACH_SEKUNDEN,
          },
          offlineNachSekunden: config.PORTAL_OFFLINE_NACH_SEKUNDEN,
          portalUrl: config.PORTAL_OEFFENTLICHE_URL === '' ? null : config.PORTAL_OEFFENTLICHE_URL,
          pushMitNamen: config.ALARM_PUSH_MIT_NAMEN,
        },
      }, config.ALARM_PRUEFUNG_SEKUNDEN * 1000, config.ALARM_ANLAUF_SEKUNDEN * 1000, server.log)
    : () => {}
  server.log.info(`Alarme ${config.ALARME_AKTIV ? 'aktiv' : 'aus'}; Benachrichtigung über: ${kanaele.length > 0 ? kanaele.map(k => k.name).join(', ') : 'nichts eingerichtet (nur Anzeige im Portal)'}`)

  const beenden = async (signal: string) => {
    server.log.info(`${signal} empfangen — fahre herunter`)
    try {
      stopAlarme()
      await server.close()
      await sql.end({ timeout: 5 })
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGTERM', () => { void beenden('SIGTERM') })
  process.on('SIGINT',  () => { void beenden('SIGINT') })

  await server.listen({ port: config.PORT, host: '0.0.0.0' })
}

main().catch((err) => {
  console.error('Portal konnte nicht starten:', err instanceof Error ? err.message : err)
  process.exit(1)
})
