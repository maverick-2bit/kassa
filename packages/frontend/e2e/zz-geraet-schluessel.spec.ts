/**
 * Geräte-Schlüssel im echten Browser: Gerät sichern, danach den GESAMTEN Browserspeicher leeren (wie CCleaner & Co.)
 * und ohne neuen Code wieder hineinkommen.
 *
 * Eigenes Backend mit GERAETE_FREIGABE=true und eigener Datenbank: Die übrige Suite läuft ohne Freigabe. Die Seite kommt
 * vom normalen Preview, aber über „localhost" — für eine IP-Adresse erlauben Browser keine Schlüssel.
 * Windows Hello ersetzt der virtuelle Authenticator von Chromium.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import postgres from 'postgres'

const PORT     = 3017
const BACKEND  = `http://127.0.0.1:${PORT}`
const SEITE    = 'http://localhost:5173'
const EMAIL    = 'chef@schluessel-e2e.at'
const PASSWORT = 'schluessel-e2e-123'
const BASIS    = process.env.E2E_BASIS_DATABASE_URL ?? 'postgresql://kassa:kassa@localhost:5432/kassa'
const DB       = `kassa_e2e_${randomBytes(5).toString('hex')}`

let backend: ChildProcess | undefined

async function sql(befehl: string): Promise<void> {
  const admin = postgres(BASIS, { max: 1 })
  try { await admin.unsafe(befehl) } finally { await admin.end() }
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(120_000)
  await sql(`CREATE DATABASE ${DB}`)
  const url = new URL(BASIS)
  url.pathname = `/${DB}`
  backend = spawn('npx tsx src/index.ts', {
    cwd: resolve(dirname(fileURLToPath(import.meta.url)), '../../backend'),
    shell: true, stdio: 'ignore', detached: process.platform !== 'win32',
    env: {
      ...process.env, DATABASE_URL: url.toString(), PORT: String(PORT), FO_STUB: 'true', NODE_ENV: 'test', LOG_LEVEL: 'warn',
      MASTER_PASSPHRASE: 'e2e-master-passphrase-0123456789', JWT_SECRET: 'e2e-jwt-secret-key-mindestens-32-zeichen-lang',
      GERAETE_FREIGABE: 'true', CORS_ORIGIN: SEITE, LOGIN_RATE_LIMIT_MAX: '1000',
    },
  })
  await expect.poll(async () => (await request.get(`${BACKEND}/api/health`).catch(() => null))?.status(), { timeout: 90_000 }).toBe(200)
  const res = await request.post(`${BACKEND}/api/setup`, { data: {
    firmenname: 'Schlüssel E2E GmbH', uid: 'ATU12121212', kassenId: 'GS-E2E',
    finanzOnline: { teilnehmerId: 'TID-GS', benutzerkennung: 'BID-GS', pin: 'PIN-GS' }, umgebung: 'test',
    admin: { name: 'Chef', email: EMAIL, passwort: PASSWORT },
  } })
  expect(res.status(), await res.text()).toBe(201)
})

test.afterAll(async () => {
  if (backend?.pid) {
    // Samt Kindprozessen (npx → tsx → node), sonst bliebe der Server übrig
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(backend.pid), '/T', '/F'])
    else process.kill(-backend.pid, 'SIGTERM')
  }
  await sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`)
})

test('gesichertes Gerät: nach dem Leeren des Browsers ohne neuen Code wieder hinein', async ({ page, context }) => {
  await context.route('**/api/**', (route) => {
    const u = new URL(route.request().url())
    return route.continue({ url: `${BACKEND}${u.pathname}${u.search}` })
  })
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
    isUserVerified: true, automaticPresenceSimulation: true,
  } })

  const anmelden = async () => {
    await page.goto(`${SEITE}/login`)
    const mail = page.locator('#email')
    await page.getByRole('button', { name: 'E-Mail & Passwort' }).click()
    await mail.fill(EMAIL)
    await page.locator('#passwort').fill(PASSWORT)
    await page.locator('form button[type=submit]').click()
  }

  // Erstes Gerät: gibt sich frei, die Kassa bietet das Sichern an
  await anmelden()
  const banner = page.getByTestId('geraet-sichern-banner')
  await expect(banner).toBeVisible()
  await banner.getByRole('button', { name: 'Jetzt sichern' }).click()
  await expect(banner).toBeHidden()
  expect((await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials).toHaveLength(1)

  // Aufräumprogramm: Cookies, localStorage, IndexedDB, Service Worker, Cache — alles weg
  await page.goto('about:blank')
  await cdp.send('Storage.clearDataForOrigin', { origin: SEITE, storageTypes: 'all' })
  await context.clearCookies()

  await anmelden()
  const freigeben = page.getByTestId('geraet-freigeben')
  await expect(freigeben).toBeVisible()
  await freigeben.getByRole('button', { name: /Windows Hello/ }).click()
  await expect(freigeben).toBeHidden()
  await expect(page).not.toHaveURL(/\/login/)
  // Dasselbe, schon gesicherte Gerät — kein Hinweis mehr
  await expect(banner).toBeHidden()

  // Ohne Schlüssel (anderes Gerät) bleibt es beim Code
  await page.goto('about:blank')
  await cdp.send('Storage.clearDataForOrigin', { origin: SEITE, storageTypes: 'all' })
  await cdp.send('WebAuthn.clearCredentials', { authenticatorId })
  await anmelden()
  await freigeben.getByRole('button', { name: /Windows Hello/ }).click()
  await expect(freigeben.getByRole('alert')).toContainText('Code')
  await expect(freigeben.getByLabel('Code zur Gerätefreigabe')).toBeVisible()
})
