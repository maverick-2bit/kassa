/**
 * Gemeinsamer Test-Server-Builder.
 * Registriert das Auth-Plugin + alle Routen mit gemeinsamer Test-Config.
 * Liefert zusätzlich einen Token-Generator für authentifizierte Aufrufe.
 */

import type { FastifyInstance } from 'fastify'
import { buildServer } from '../../src/server.js'
import type { Db } from '../../src/db/client.js'
import type { Berechtigung, Rolle } from '@kassa/shared'
import type { ApduTransport, FinanzOnlineClient } from '@kassa/rksv'
import type { Config } from '../../src/config.js'
import type { ShopStripe } from '../../src/services/ticketshop.service.js'
import type { RoutenEintrag } from '../../src/server.js'

import type { ScanOptionen } from '../../src/services/netzscan/netzscan.service.js'
export const TEST_MASTER    = 'test-passphrase-long-enough'
export const TEST_JWT_SECRET = 'test-jwt-secret-key-very-long-and-secret-12345'
/**
 * Einrichtungs-Schlüssel des Test-Servers: Tests, die einen ZWEITEN Mandanten per POST /api/setup anlegen
 * (die Installation hat dann schon Benutzer), schicken ihn als Header — `{ 'x-setup-token': TEST_SETUP_TOKEN }`.
 * Der erste Mandant einer leeren Datenbank braucht nichts.
 */
export const TEST_SETUP_TOKEN = 'test-setup-token-0123456789abcdef'

export const TEST_MANDANT_ID = '10000000-0000-0000-0000-000000000001'
export const TEST_USER_ID    = '20000000-0000-0000-0000-000000000001'

export interface TestServer {
  fastify: FastifyInstance
  /** Erzeugt einen gültigen JWT für die Tests */
  signTestToken: (overrides?: {
    sub?:            string
    mandantId?:      string
    rolle?:          Rolle
    name?:           string
    berechtigungen?: Berechtigung[]
  }) => string
  authHeader: (overrides?: Parameters<TestServer['signTestToken']>[0]) => { authorization: string }
  close: () => Promise<void>
}

export interface BuildTestServerOptions {
  finanzOnlineClient?: FinanzOnlineClient
  /** Einzelne Config-Werte überschreiben (z. B. SMTP für Mail-Tests) */
  config?: Partial<Config>
  /** Stripe-Zugriffe des Ticketshops ersetzen (Bezahlseite ohne Netz) */
  ticketshopStripe?: ShopStripe
  /** Globales Rate-Limit (Anfragen/Minute je Client) — Standard im Test: praktisch aus */
  rateLimitMax?: number
  /** Limit der Einrichtungs-Route (Anfragen/Minute je Client) — Standard im Test: praktisch aus */
  setupRateLimitMax?: number
  /** Log-Zeilen abfangen (dazu config.LOG_LEVEL setzen — Standard im Test: 'fatal') */
  logStream?: { write: (zeile: string) => void }
  /** Alle registrierten Routen samt Wächtern einsammeln (tests/route-schutz.test.ts) */
  routenRegister?: RoutenEintrag[]
  /** Weg zur Signaturkarte (in Tests: SimulierteSignaturkarte) */
  kartenTransport?: ApduTransport
  /** Werkzeuge des Netzscans (in Tests: kein echtes Netz) */
  netzscan?: ScanOptionen
}

export async function buildTestServer(db: Db, opts: BuildTestServerOptions = {}): Promise<TestServer> {
  const fastify = await buildServer({
    config: {
      DATABASE_URL:      'postgresql://test',
      MASTER_PASSPHRASE: TEST_MASTER,
      JWT_SECRET:        TEST_JWT_SECRET,
      JWT_EXPIRES_IN:    '1h',
      PORT:              3000,
      LOG_LEVEL:         'fatal',
      CORS_ORIGIN:       '*',
      NODE_ENV:          'test',
      GERAETE_FREIGABE:  false,
      MONITORING_TOKEN:  'test-monitoring-token',
      SETUP_TOKEN:       TEST_SETUP_TOKEN,
      LOGIN_RATE_LIMIT_MAX: 10,
      DB_BACKUP_MAX_AGE_STUNDEN:  26,
      DEP_BACKUP_MAX_AGE_STUNDEN: 26,
      ...opts.config,
    },
    db,
    // Messpunkt für den Plattenplatz — im Test das Arbeitsverzeichnis, damit
    // wirklich gemessen wird statt in den „unbekannt"-Zweig zu fallen.
    dbBackupDir: process.cwd(),
    // Hermetische Plattenplatz-Messung: Tests dürfen nicht rot werden, weil die
    // ECHTE Platte des Entwickler-Rechners vollläuft (so geschehen: Hyper-V-VM
    // → 0,1 GB frei → drei Monitoring-Tests kippten ohne Bug). 300 von 500 GB
    // frei = deterministisch „ok".
    statfsFn: async () => ({ bsize: 1, blocks: 500 * 1024 ** 3, bavail: 300 * 1024 ** 3 }),
    ...(opts.ticketshopStripe ? { ticketshopStripe: opts.ticketshopStripe } : {}),
    ...(opts.rateLimitMax !== undefined && { rateLimitMax: opts.rateLimitMax }),
    ...(opts.setupRateLimitMax !== undefined && { setupRateLimitMax: opts.setupRateLimitMax }),
    ...(opts.logStream && { logStream: opts.logStream }),
    ...(opts.routenRegister && { routenRegister: opts.routenRegister }),
    ...(opts.netzscan && { netzscan: opts.netzscan }),
    setupDeps: {
      db,
      masterPassphrase: TEST_MASTER,
      ...(opts.finanzOnlineClient && { rksvOptionen: { finanzOnlineClient: opts.finanzOnlineClient } }),
      ...(opts.kartenTransport && { kartenTransport: opts.kartenTransport }),
      lokaleAtrustUrlErlaubt: true,
    },
    belegDeps: {
      db,
      masterPassphrase: TEST_MASTER,
      ...(opts.finanzOnlineClient && { finanzOnlineClient: opts.finanzOnlineClient }),
      ...(opts.kartenTransport && { kartenTransport: opts.kartenTransport }),
    },
  })

  await fastify.ready()

  const signTestToken: TestServer['signTestToken'] = (overrides = {}) =>
    fastify.jwt.sign({
      sub:             overrides.sub             ?? TEST_USER_ID,
      mandantId:       overrides.mandantId       ?? TEST_MANDANT_ID,
      rolle:           overrides.rolle           ?? 'admin',
      name:            overrides.name            ?? 'Test User',
      berechtigungen:  overrides.berechtigungen  ?? [],
    })

  return {
    fastify,
    signTestToken,
    authHeader: (overrides) => ({ authorization: `Bearer ${signTestToken(overrides)}` }),
    close:      () => fastify.close(),
  }
}
