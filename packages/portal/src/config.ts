/**
 * Portal-Konfiguration aus Umgebungsvariablen.
 * Wird beim Start validiert — fehlt eine Pflichtvariable, bricht das Portal ab.
 */

import { z } from 'zod'
import { istPrivaterSchluessel } from './auth/auftrag-signatur.js'

const ConfigSchema = z.object({
  DATABASE_URL: z.string().url(),
  /** Signiert die Sitzungen. Geheim, zufällig, mindestens 32 Zeichen. */
  PORTAL_JWT_SECRET: z.string().min(32, 'PORTAL_JWT_SECRET muss mindestens 32 Zeichen lang sein'),
  /** Verschlüsselt die TOTP-Geheimnisse in der Datenbank. Geheim, zufällig, mindestens 32 Zeichen. */
  PORTAL_MASTER_KEY: z.string().min(32, 'PORTAL_MASTER_KEY muss mindestens 32 Zeichen lang sein'),
  PORT:      z.coerce.number().int().min(1).max(65535).default(3100),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  NODE_ENV:  z.enum(['development', 'test', 'production']).default('development'),
  /** Hinter einem Reverse-Proxy: die echte Client-Adresse aus X-Forwarded-For nehmen (Rate-Limit, Log). */
  TRUST_PROXY: z.string().optional().default('false').transform(v => v === 'true' || v === '1'),
  /** Erlaubter Ursprung einer getrennt ausgelieferten Oberfläche. Leer = kein CORS. */
  CORS_ORIGIN: z.string().optional().default('').transform(v => v.trim()),
  /** Nach so vielen Sekunden ohne Meldung gilt eine Box als offline. */
  PORTAL_OFFLINE_NACH_SEKUNDEN: z.coerce.number().int().min(60).max(86_400).default(600),
  /** Gültigkeit einer Sitzung in Stunden. */
  PORTAL_SITZUNG_STUNDEN: z.coerce.number().int().min(1).max(72).default(8),

  // ---- Alarme -------------------------------------------------------------------------------------------------
  /** Öffentliche Adresse des Portals (für Links in Benachrichtigungen), z. B. https://portal.example.at */
  PORTAL_OEFFENTLICHE_URL: z.string().optional().default('').transform(v => v.trim().replace(/\/+$/, '')),
  /** Alarmprüfung ein/aus. Ohne Benachrichtigungsweg werden Alarme trotzdem erkannt und in der Oberfläche gezeigt. */
  ALARME_AKTIV: z.string().optional().default('true').transform(v => !(v === 'false' || v === '0')),
  /** Wie oft die Alarme geprüft werden. */
  ALARM_PRUEFUNG_SEKUNDEN: z.coerce.number().int().min(10).max(3600).default(60),
  /**
   * Anlaufzeit nach dem Start, bevor zum ersten Mal geprüft wird. Nach einem Neustart haben die Boxen sich noch nicht
   * wieder gemeldet; ohne Anlaufzeit stünden alle als „offline" da und lösten gemeinsam Alarm aus.
   */
  ALARM_ANLAUF_SEKUNDEN: z.coerce.number().int().min(0).max(3600).default(180),
  /** Eine Warnung löst erst aus, wenn sie so lange besteht (Kritisches sofort). */
  ALARM_WARNUNG_NACH_MINUTEN: z.coerce.number().int().min(0).max(1440).default(30),
  /** Ein kritischer, unquittierter Alarm erinnert alle so viele Stunden (0 = nie). */
  ALARM_ERINNERUNG_STUNDEN: z.coerce.number().int().min(0).max(168).default(4),
  /** Ein Problem gilt erst als behoben, wenn es so lange nicht mehr gesehen wurde (gegen Flackern). */
  ALARM_BEHOBEN_NACH_SEKUNDEN: z.coerce.number().int().min(0).max(3600).default(120),

  // ---- Aufträge an die Boxen (Betrieb einrichten) ----------------------------------------------------------------
  /**
   * Privater Ed25519-Schlüssel (base64, PKCS#8), mit dem das Portal Aufträge unterschreibt. Erzeugen mit
   * `pnpm --filter @kassa/portal auftrag-schluessel`. Ohne ihn lassen sich keine Aufträge anlegen. GEHEIM.
   */
  PORTAL_AUFTRAG_SCHLUESSEL: z.string().optional().default('').transform(v => v.trim()),
  /** So lange ist ein Auftrag gültig, danach führt die Box ihn nicht mehr aus. */
  AUFTRAG_GUELTIG_STUNDEN: z.coerce.number().int().min(1).max(720).default(72),

  // E-Mail (dieselben Namen wie in der Kassa — das Postfach lässt sich mitbenutzen)
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  /** Empfänger der Alarm-Mails, durch Komma getrennt. */
  ALARM_EMAIL_AN: z.string().optional().default('').transform(v => v.split(',').map(s => s.trim()).filter(Boolean)),

  // Push über ntfy (am besten selbst gehostet)
  NTFY_URL:   z.string().optional().default('').transform(v => v.trim().replace(/\/+$/, '')),
  NTFY_TOPIC: z.string().optional().default('').transform(v => v.trim()),
  NTFY_TOKEN: z.string().optional(),
  /**
   * Push-Nachrichten enthalten standardmäßig KEINE Namen (nur „Box …d4Qo — Datenbank nicht erreichbar"): auch ein
   * selbst gehosteter Push-Server ist ein Dritter auf dem Weg zum Handy. Mails enthalten immer die Namen.
   */
  ALARM_PUSH_MIT_NAMEN: z.string().optional().default('false').transform(v => v === 'true' || v === '1'),
})

export type Config = z.infer<typeof ConfigSchema>

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = ConfigSchema.safeParse(env)
  if (!result.success) {
    const probleme = result.error.issues.map(i => `  - ${i.path.join('.') || '(Konfiguration)'}: ${i.message}`).join('\n')
    throw new Error(`Ungültige Portal-Konfiguration:\n${probleme}`)
  }
  if (result.data.PORTAL_AUFTRAG_SCHLUESSEL !== '' && !istPrivaterSchluessel(result.data.PORTAL_AUFTRAG_SCHLUESSEL)) {
    throw new Error('Ungültige Portal-Konfiguration:\n  - PORTAL_AUFTRAG_SCHLUESSEL: kein privater Ed25519-Schlüssel (erzeugen mit „pnpm --filter @kassa/portal auftrag-schluessel“)')
  }
  return result.data
}
