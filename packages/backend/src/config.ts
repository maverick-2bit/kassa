/**
 * Server-Konfiguration aus Umgebungsvariablen.
 * Wird beim Start validiert — fehlt eine Pflichtvariable, bricht der Server ab.
 */

import { z } from 'zod'
import { FON_HERSTELLER_ID_MUSTER } from '@kassa/rksv'

const ConfigSchema = z.object({
  DATABASE_URL:      z.string().url(),
  MASTER_PASSPHRASE: z.string().min(16, 'MASTER_PASSPHRASE muss mindestens 16 Zeichen lang sein'),
  /** JWT-Signing-Key — geheim, lang, in Produktion zufällig generieren */
  JWT_SECRET:        z.string().min(32, 'JWT_SECRET muss mindestens 32 Zeichen lang sein'),
  /** JWT-Gültigkeitsdauer als Fastify-JWT-Format, z. B. "8h", "30m" */
  JWT_EXPIRES_IN:    z.string().default('8h'),
  /**
   * Gerätefreigabe (STANDARD AUS): Anmelden darf sich nur, wer an einem freigegebenen Gerät sitzt — für Kassen, die
   * über das Internet erreichbar sind (ops/zentral). Siehe services/geraete-freigabe.service.ts.
   */
  GERAETE_FREIGABE:  z.string().optional().default('false').transform(v => v === 'true' || v === '1'),
  PORT:              z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL:         z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  CORS_ORIGIN:       z.string().default('http://localhost:5173'),
  NODE_ENV:          z.enum(['development', 'test', 'production']).default('development'),
  /**
   * Stubt FinanzOnline (keine echten SOAP-Calls) — für lokale Entwicklung/E2E,
   * damit eine Kasse ohne echte FO-Testzugangsdaten eingerichtet werden kann.
   * In Produktion verboten (index.ts bricht beim Start ab).
   */
  FO_STUB:           z.string().optional().default('false').transform(v => v === 'true' || v === '1'),
  /**
   * Hersteller-ID für den FinanzOnline-Login: die UID-Nummer des SOFTWAREHERSTELLERS (10–24 Buchstaben/Ziffern,
   * ohne Leerzeichen, z. B. ATU12345678) — nicht die des Betriebs, der die Kassa benutzt. Leer/nicht gesetzt =
   * ein Platzhalter, der das Schema erfüllt, aber kein echter Wert ist (FinanzOnline wird ihn voraussichtlich
   * ablehnen; die Fehlermeldung sagt es). Wird einmal je Installation eingetragen.
   */
  FON_HERSTELLER_ID: z.string().optional()
    .transform(v => (v === undefined || v.trim() === '' ? undefined : v.trim()))
    .refine(
      v => v === undefined || FON_HERSTELLER_ID_MUSTER.test(v),
      'FON_HERSTELLER_ID muss aus 10 bis 24 Buchstaben und Ziffern bestehen (UID des Softwareherstellers ohne Leerzeichen, z. B. ATU12345678)',
    ),

  /**
   * Kartenbrücke am Kassen-PC für die Signaturkarte (Signatureinheit „A-Trust a.sign RK CHIP", ops/kartenbruecke).
   * Aus dem Docker-Container ist der PC unter host.docker.internal erreichbar. Ohne KARTENBRUECKE_SCHLUESSEL
   * ist die Signaturkarte nicht verfügbar (der Installer der Brücke trägt beides in die .env ein).
   */
  KARTENBRUECKE_URL: z.string().optional()
    .transform(v => (v === undefined || v.trim() === '' ? 'http://host.docker.internal:47110' : v.trim().replace(/\/+$/, '')))
    // Nur der eigene PC: Über die Verbindung gehen Kartenbefehle samt PIN — nie im Klartext durchs LAN
    .refine(v => {
      try { const u = new URL(v); return /^https?:$/.test(u.protocol) && ['127.0.0.1', 'localhost', 'host.docker.internal', '[::1]'].includes(u.hostname) }
      catch { return false }
    }, 'KARTENBRUECKE_URL muss auf den eigenen PC zeigen (host.docker.internal, 127.0.0.1 oder localhost)'),
  KARTENBRUECKE_SCHLUESSEL: z.string().optional()
    .transform(v => (v === undefined || v.trim() === '' ? undefined : v.trim()))
    .refine(v => v === undefined || v.length >= 32, 'KARTENBRUECKE_SCHLUESSEL muss mindestens 32 Zeichen lang sein'),
  /**
   * Simulierte Signaturkarte statt der Brücke (PIN 123456, Zertifikat je Start neu) — nur für Entwicklung und
   * E2E-Tests. In Produktion verboten (index.ts bricht beim Start ab).
   */
  KARTE_SIMULATOR:   z.string().optional().default('false').transform(v => v === 'true' || v === '1'),

  /**
   * Geheimes Token für den externen Monitoring-Endpoint (GET /api/monitoring/status
   * ?token=…). Nicht gesetzt = Endpoint deaktiviert (404). Für Uptime-Monitore
   * (Healthchecks.io, Uptime Kuma): 200 = gesund, 503 = degradiert.
   */
  MONITORING_TOKEN:  z.string().optional(),

  /**
   * Serviceportal (optional): Adresse des Portals und das Token DIESER Box. Beides gesetzt = die Box meldet ihren
   * technischen Zustand (Erreichbarkeit, Version, Sicherungen, Geräte, Fehler — nie Umsätze oder Belege) alle
   * PORTAL_INTERVALL_SEKUNDEN an das Portal. Leer = aus. Die Box ruft von sich aus nach außen; ein offener Port ist
   * nicht nötig. Das Token (mindestens 24 Zeichen) vergibt das Portal je Box.
   */
  PORTAL_URL: z.string().optional()
    .transform(v => (v === undefined || v.trim() === '' ? undefined : v.trim().replace(/\/+$/, '')))
    .refine(v => v === undefined || /^https?:\/\/[^\s/]+/.test(v), 'PORTAL_URL muss mit http:// oder https:// beginnen'),
  PORTAL_TOKEN: z.string().optional()
    .transform(v => (v === undefined || v.trim() === '' ? undefined : v.trim()))
    .refine(v => v === undefined || v.length >= 24, 'PORTAL_TOKEN muss mindestens 24 Zeichen lang sein'),
  PORTAL_INTERVALL_SEKUNDEN: z.preprocess(
    v => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().min(30).max(3600).default(60),
  ),

  /**
   * Aufträge vom Serviceportal (optional, STANDARD AUS): Die Box holt beim Portal Aufträge ab (Layout anwenden,
   * Bonierdrucker anlegen, Kassen benennen) und führt sie aus — aber nur, wenn
   *   1. PORTAL_AUFTRAEGE_AKTIV=true gesetzt ist,
   *   2. die Signatur zum öffentlichen Schlüssel PORTAL_AUFTRAG_OEFFENTLICH passt (base64, SPKI; erzeugt mit
   *      `pnpm --filter @kassa/portal auftrag-schluessel` — den privaten Schlüssel hat nur das Portal),
   *   3. der Auftrag für genau diese Box (PORTAL_TOKEN) bestimmt und noch gültig ist.
   * Ohne PORTAL_URL/PORTAL_TOKEN passiert nichts. Kassen anlegen, Löschen und Zugangsdaten gibt es auf diesem Weg nie.
   */
  PORTAL_AUFTRAEGE_AKTIV: z.string().optional().default('false').transform(v => v === 'true' || v === '1'),
  PORTAL_AUFTRAG_OEFFENTLICH: z.string().optional()
    .transform(v => (v === undefined || v.trim() === '' ? undefined : v.trim()))
    .refine(v => v === undefined || /^[A-Za-z0-9+/=]{40,200}$/.test(v), 'PORTAL_AUFTRAG_OEFFENTLICH ist kein gültiger öffentlicher Schlüssel (base64)'),
  /**
   * Netzscan per Portal-Auftrag (optional, STANDARD AUS, zusätzlich zu PORTAL_AUFTRAEGE_AKTIV): Die Box darf auf einen
   * signierten Auftrag hin ihr LAN nach Druckern durchsuchen — nur private Netze, höchstens /24 je Bereich, nur
   * TCP-Verbindungsaufbau (9100/515/631/80/443) und SNMP-Abfrage. Das Ergebnis (Adressen, offene Ports, Modell) geht ans
   * Portal. Ohne diesen Schalter lehnt die Box jeden Scan-Auftrag ab. Der Scan in den Kassa-Einstellungen braucht ihn nicht.
   */
  PORTAL_NETZSCAN_AKTIV: z.string().optional().default('false').transform(v => v === 'true' || v === '1'),
  /**
   * Zugänge über das Serviceportal (optional, STANDARD AUS): Die Box meldet ihre Benutzerkonten (Name, E-Mail, Rolle,
   * Stand des Passworts — nie Passwörter oder PINs) und die freigegebenen Geräte ans Portal und nimmt dessen Aufträge
   * „vorläufiges Passwort", „Passwort-Link per Mail" und „Geräte-Code" an. Gedacht für Kassen, die der Betreiber
   * betreut (Auftragsverarbeitung mit dem Kunden). Braucht für die Aufträge zusätzlich PORTAL_AUFTRAEGE_AKTIV.
   */
  PORTAL_BENUTZER_AKTIV: z.string().optional().default('false').transform(v => v === 'true' || v === '1'),
  // RKSV übers Portal (STANDARD AN, wirkt nur mit PORTAL_URL/PORTAL_TOKEN): Sonderbelege (Start-, Null-, Monats-,
  // Jahres-, Schlussbeleg) ins Archiv des Portals laden; mit PORTAL_AUFTRAEGE_AKTIV auch Null-/Monats-/Jahresbelege und
  // DEP-Exporte auf Auftrag des Portals. Sonderbelege enthalten keine Umsätze einzelner Gäste und keine Personendaten.
  PORTAL_RKSV_AKTIV: z.string().optional().default('true').transform(v => v === 'true' || v === '1'),
  // Monatsbeleg automatisch (STANDARD AN): am Monatsletzten zur Uhrzeit des Auto-Tagesabschlusses (ab 12:00), sonst
  // um 23:59; im Dezember der Jahresbeleg. Verpasst (Kassa aus) → beim nächsten Start nachgeholt, solange im neuen Monat
  // noch kein Umsatz gebucht ist. Jeder Sonderbeleg landet als PDF im Ordner der Kasse (DEP_BACKUP_DIR/sonderbelege).
  MONATSBELEG_AUTO: z.string().optional().default('true').transform(v => v === 'true' || v === '1'),
  PORTAL_AUFTRAEGE_INTERVALL_SEKUNDEN: z.preprocess(
    v => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().min(30).max(3600).default(30),
  ),

  /**
   * Einrichtungs-Schlüssel (optional): Wer ihn im Header `x-setup-token` mitschickt, darf
   * POST /api/setup auch auf einer SCHON EINGERICHTETEN Installation aufrufen und einen weiteren
   * Mandanten anlegen — ohne als Betreiber angemeldet zu sein. Gedacht als Notweg und für Skripte
   * und Tests; im Alltag legt der angemeldete Betreiber Mandanten an. Leer oder nicht gesetzt =
   * dieser Weg ist zu. Mindestens 24 Zeichen (der Schlüssel schützt die ganze Installation).
   */
  SETUP_TOKEN: z.string().optional()
    .transform(v => (v === undefined || v.trim() === '' ? undefined : v.trim()))
    .refine(v => v === undefined || v.length >= 24, 'SETUP_TOKEN muss mindestens 24 Zeichen lang sein'),
  /**
   * Anmeldungen je Minute und Client-IP (POST /api/auth/login und /pin-login) — Brute-Force-Schutz, Standard 10.
   * Nur der E2E-Lauf stellt das hoch: Seine Specs melden sich im Sekundentakt von EINER IP an, 143 Tests in wenigen
   * Minuten; mit 10/min fielen ältere Specs bei 429 in den Setup-Rückfall und scheiterten (Login-Limit-Kaskade).
   */
  LOGIN_RATE_LIMIT_MAX: z.preprocess(
    v => (typeof v === 'string' && v.trim() === '' ? undefined : v),   // leere Zeile in der .env = Standard
    z.coerce.number().int().min(1).max(100_000).default(10),
  ),
  /** Schwelle (Stunden), ab der die letzte DB-Sicherung als veraltet gilt. */
  DB_BACKUP_MAX_AGE_STUNDEN:  z.coerce.number().int().min(1).default(26),
  /** Schwelle (Stunden), ab der die letzte DEP-Sicherung als veraltet gilt. */
  DEP_BACKUP_MAX_AGE_STUNDEN: z.coerce.number().int().min(1).default(26),
  /** Ab diesem Alter (Stunden) gilt die Sicherung außer Haus als veraltet (wie BACKUP_MAX_AGE_STUNDEN im Healthcheck). */
  AUSSER_HAUS_MAX_AGE_STUNDEN: z.coerce.number().int().min(1).default(26),
  /** Status-Marker des Dienstes „backup" (nur lesend eingehängt). Leer = Installation ohne diesen Dienst, keine Aussage. */
  AUSSER_HAUS_STATUS_DIR: z.string().optional().default('').transform(v => v.trim()),
  /** Verzeichnis für DEP-Sicherungsdateien (absolut oder relativ zum CWD) */
  DEP_BACKUP_DIR:    z.string().default('./dep-backups'),
  /** Verzeichnis für PostgreSQL-DB-Dumps */
  DB_BACKUP_DIR:     z.string().default('./db-backups'),
  /** Anzahl DB-Backups die aufbewahrt werden (ältere werden gelöscht) */
  DB_BACKUP_RETENTION: z.coerce.number().int().min(1).max(365).default(30),

  // ── SMTP (optional — wenn nicht gesetzt, ist E-Mail-Versand deaktiviert) ──
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),

  // ── Stripe (optional — fehlen die Keys, ist die Gast-Onlinezahlung deaktiviert
  //    und läuft nur der Demo-Pfad in Dev/Test). Ein globales Konto. ──
  STRIPE_SECRET_KEY:     z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
})

export type Config = z.infer<typeof ConfigSchema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = ConfigSchema.safeParse(env)
  if (!result.success) {
    const formatted = result.error.issues
      .map(i => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n')
    throw new Error(`Ungültige Konfiguration:\n${formatted}`)
  }
  return result.data
}
