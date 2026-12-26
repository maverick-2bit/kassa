import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Einstellungen → System → Datenbank-Backups: Stand der verschlüsselten Sicherung außer Haus.
 * Den Stand schreibt sonst der Dienst „backup" (Docker) — im E2E gibt es ihn nicht, die Antwort wird ergänzt.
 *
 * Der Dateiname sortiert hinter onboarding.spec.ts (siehe system-fernwartung.spec.ts).
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

test.use({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
test.setTimeout(150_000)

async function login(request: APIRequestContext) {
  const body = { data: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT } }
  let res = await request.post('/api/auth/login', body)
  for (let i = 0; i < 6 && res.status() === 429; i++) {
    await new Promise(r => setTimeout(r, Math.min(Number(res.headers()['retry-after']) || 10, 65) * 1000))
    res = await request.post('/api/auth/login', body)
  }
  if (!res.ok()) {
    // Solo-Lauf gegen frische DB
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Außer Haus GmbH', uid: 'ATU87654333', kassenId: 'E2E-AH-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await request.post('/api/auth/login', body)
  }
  return await res.json() as { token: string; user: unknown; mandant: { id: string }; kassen: { id: string }[] }
}

async function oeffne(page: Page, ausserHaus: unknown) {
  await page.route('**/api/admin/monitoring', async route => {
    const antwort = await route.fetch()
    await route.fulfill({ response: antwort, json: { ...await antwort.json(), ausserHaus } })
  })
  await page.goto('/einstellungen?bereich=system')
  await expect(page.getByRole('heading', { name: 'Datenbank-Backups' })).toBeVisible()
}

test('Stand der Sicherung außer Haus: nicht eingerichtet, in Ordnung, ohne Schlüssel, veraltet', async ({ page, request }) => {
  await expect.poll(async () => (await request.get('/api/health')).status(), { timeout: 35_000 }).toBe(200)
  const l = await login(request)
  await page.addInitScript((d) => { for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v) }, {
    'kassa:token': l.token, 'kassa:auth': JSON.stringify({ user: l.user, mandant: l.mandant, kassen: l.kassen }),
    'kassa:mandantId': l.mandant.id, 'kassa:kasseId': l.kassen[0]!.id,
  })
  const gut = {
    zustand: 'ok', letzteSicherung: new Date().toISOString(), alterStunden: 0, schluesselDabei: true,
    letztePruefung: new Date().toISOString(), pruefungFehlgeschlagen: false,
  }
  const hinweis = page.getByTestId('ausser-haus')

  await oeffne(page, { ...gut, zustand: 'aus', letzteSicherung: null, schluesselDabei: false })
  await expect(hinweis).toContainText('Keine Sicherung außer Haus eingerichtet')
  await expect(hinweis).toContainText('nur auf diesem Gerät')
  await page.unrouteAll()

  await oeffne(page, gut)
  await expect(hinweis).toContainText('mit den Schlüsseln der Kassa')
  if (process.env.BILD) await hinweis.locator('xpath=ancestor::section').screenshot({ path: process.env.BILD })
  await page.unrouteAll()

  await oeffne(page, { ...gut, schluesselDabei: false })
  await expect(hinweis).toContainText('.env getrennt aufbewahren')
  await page.unrouteAll()

  await oeffne(page, { ...gut, zustand: 'veraltet' })
  await expect(hinweis).toContainText('veraltet')
  await page.unrouteAll()

  // Installation ohne den Dienst: keine Aussage statt einer falschen
  await oeffne(page, null)
  await expect(hinweis).toHaveCount(0)
})
