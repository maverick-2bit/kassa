/**
 * Backend-Einstiegspunkt.
 * Lädt die Konfiguration, baut den Server und startet ihn.
 */

import { loadConfig } from './config.js'
import { createDbWithPool } from './db/client.js'
import { runMigrations } from './db/migrate.js'
import { buildServer } from './server.js'
import { starteDepSicherungsCron } from './services/dep-sicherung.cron.js'
import { starteDbBackupCron }      from './services/db-backup.cron.js'
import { starteAutoAbschlussCron } from './services/auto-abschluss.cron.js'
import { starteSeeSondeCron } from './services/see-sonde.cron.js'
import { starteWartungCron } from './services/wartung.cron.js'
import { starteMelderCron } from './services/portal-melder.cron.js'
import { starteAuftraegeCron } from './services/portal-auftraege.cron.js'
import { starteMonatsbelegCron } from './services/monatsbeleg.cron.js'
import { starteDruckerKeepAliveCron } from './services/drucker-keepalive.cron.js'
import { starteTicketshopCron } from './services/ticketshop.cron.js'
import { starteTicketDatenschutzCron } from './services/ticket-datenschutz.cron.js'
import { erstelleStubFinanzOnlineClient } from './services/finanz-online.stub.js'
import { KartenbrueckeTransport, SimulierteSignaturkarte } from '@kassa/rksv'

async function main(): Promise<void> {
  const config = loadConfig()

  // Migrationen vor dem Server-Start ausführen
  console.info('Führe Datenbankmigrationen aus…')
  await runMigrations(config.DATABASE_URL)
  console.info('Migrationen abgeschlossen.')

  const { db, sql } = createDbWithPool(config.DATABASE_URL)

  // FinanzOnline-Stub für lokale Entwicklung/E2E — in Produktion strikt verboten.
  if (config.FO_STUB && config.NODE_ENV === 'production') {
    throw new Error('FO_STUB=true ist in Produktion nicht erlaubt — eine gestubte FinanzOnline-Registrierung ist keine gültige RKSV-Anmeldung.')
  }
  const stubClient = config.FO_STUB ? erstelleStubFinanzOnlineClient() : undefined
  if (config.FO_STUB) {
    console.warn('⚠️  FO_STUB aktiv — FinanzOnline wird gestubt (nur für Entwicklung/Test).')
  } else if (!config.FON_HERSTELLER_ID) {
    // Ohne eigene Hersteller-ID loggt der Client sich mit einem Platzhalter ein, den FinanzOnline voraussichtlich ablehnt.
    console.warn('FON_HERSTELLER_ID ist nicht gesetzt — FinanzOnline-Meldungen verwenden eine Platzhalter-Hersteller-ID. ' +
      'Die UID des Softwareherstellers in die .env eintragen (siehe ops/DEPLOYMENT.md).')
  }

  const rksvOptionen = {
    ...(stubClient && { finanzOnlineClient: stubClient }),
    ...(config.FON_HERSTELLER_ID && { herstellerId: config.FON_HERSTELLER_ID }),
  }

  // Signaturkarte: Kartenbrücke am PC (Produktion) oder Simulator (Entwicklung/E2E — in Produktion verboten)
  if (config.KARTE_SIMULATOR && config.NODE_ENV === 'production') {
    throw new Error('KARTE_SIMULATOR=true ist in Produktion nicht erlaubt — eine simulierte Signaturkarte signiert keine gültigen Belege.')
  }
  const kartenTransport = config.KARTE_SIMULATOR
    ? await SimulierteSignaturkarte.erzeuge()
    : config.KARTENBRUECKE_SCHLUESSEL
      ? new KartenbrueckeTransport({ url: config.KARTENBRUECKE_URL, schluessel: config.KARTENBRUECKE_SCHLUESSEL })
      : undefined
  if (config.KARTE_SIMULATOR) console.warn('⚠️  KARTE_SIMULATOR aktiv — simulierte Signaturkarte (PIN 123456, nur für Entwicklung/Test).')

  const belegDeps = {
    db,
    masterPassphrase: config.MASTER_PASSPHRASE,
    ...(kartenTransport && { kartenTransport }),
    ...(stubClient && { finanzOnlineClient: stubClient }),
    ...(config.FON_HERSTELLER_ID && { fonHerstellerId: config.FON_HERSTELLER_ID }),
  }

  const server = await buildServer({
    config,
    db,
    setupDeps: {
      db,
      masterPassphrase: config.MASTER_PASSPHRASE,
      rksvOptionen,
      ...(kartenTransport && { kartenTransport }),
      lokaleAtrustUrlErlaubt: config.NODE_ENV !== 'production',
    },
    belegDeps,
    backupDir:         config.DEP_BACKUP_DIR,
    dbBackupDir:       config.DB_BACKUP_DIR,
    dbBackupRetention: config.DB_BACKUP_RETENTION,
  })

  const stopDepCron  = starteDepSicherungsCron(db, config.DEP_BACKUP_DIR, server.log)
  const stopDbCron   = starteDbBackupCron(db, config.DATABASE_URL, config.DB_BACKUP_DIR, config.DB_BACKUP_RETENTION, server.log)
  const stopAutoCron = starteAutoAbschlussCron(db, config, server.log)
  const stopSeeSonde = starteSeeSondeCron(db, belegDeps, server.log)
  const stopWartungCron = starteWartungCron(db, config, server.log)
  const stopMelder = starteMelderCron(db, config, server.log)
  const stopAuftraege = starteAuftraegeCron(db, config, server.log, belegDeps)
  const stopMonatsbeleg = starteMonatsbelegCron(db, belegDeps, config, server.log)
  const stopKeepAlive = starteDruckerKeepAliveCron(db, server.log)
  const stopTicketshop = starteTicketshopCron(db, belegDeps, config, server.log)
  const stopTicketDatenschutz = starteTicketDatenschutzCron(db, server.log)

  // Letzte Auffanglinie für verirrte Fehler — protokollieren statt stillem Absturz
  process.on('unhandledRejection', (reason) => {
    server.log.error({ err: reason }, 'Unbehandelte Promise-Rejection')
  })
  process.on('uncaughtException', (err) => {
    server.log.fatal({ err }, 'Unbehandelte Ausnahme — Prozess wird beendet')
    // Bei einem unbekannten Fehlerzustand ist ein sauberer Neustart sicherer
    // als ein weiterlaufender Prozess mit korrupter Laufzeit.
    void shutdown('uncaughtException', 1)
  })

  let beendet = false
  async function shutdown(signal: string, exitCode = 0): Promise<void> {
    if (beendet) return
    beendet = true
    server.log.info(`${signal} empfangen — fahre sauber herunter…`)

    // Failsafe: falls das Schließen hängt, nach 10s hart beenden
    const failsafe = setTimeout(() => {
      server.log.error('Graceful Shutdown überschritt 10s — erzwinge Beendigung')
      process.exit(exitCode || 1)
    }, 10_000)
    failsafe.unref()

    try {
      stopDepCron()
      stopDbCron()
      stopAutoCron()
      stopSeeSonde()
      stopWartungCron()
      stopMelder()
      stopAuftraege()
      stopMonatsbeleg()
      stopKeepAlive()
      stopTicketshop()
      stopTicketDatenschutz()
      await server.close()   // keine neuen Requests, laufende abwarten
      await sql.end({ timeout: 5 }) // DB-Pool drainen
      server.log.info('Sauber heruntergefahren.')
    } catch (err) {
      server.log.error({ err }, 'Fehler beim Herunterfahren')
      exitCode = exitCode || 1
    } finally {
      clearTimeout(failsafe)
      process.exit(exitCode)
    }
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'))
  process.on('SIGINT',  () => void shutdown('SIGINT'))

  try {
    await server.listen({ port: config.PORT, host: '0.0.0.0' })
  } catch (err) {
    server.log.error(err)
    await sql.end({ timeout: 5 })
    process.exit(1)
  }
}

main().catch((err: unknown) => {
  console.error('Server konnte nicht gestartet werden:', err)
  process.exit(1)
})
