import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Kopfleiste am Handy: Die volle Menüleiste passt auf ~400 px nicht in eine Zeile (Menüpunkte lagen übereinander,
 * „Abmelden" war abgeschnitten). Unter 768 px gibt es deshalb eine schmale Leiste mit ☰, die die Menüpunkte
 * untereinander aufklappt.
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' })
test.setTimeout(120_000)

interface Login { token: string; user: unknown; mandant: { id: string } & Record<string, unknown>; kassen: { id: string }[] }

async function adminLogin(request: APIRequestContext): Promise<Login> {
  const body = { data: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT } }
  let res = await request.post('/api/auth/login', body)
  for (let versuch = 0; res.status() === 429 && versuch < 6; versuch++) {
    await new Promise(r => setTimeout(r, Math.min(Math.max(Number(res.headers()['retry-after']) || 10, 2), 65) * 1000))
    res = await request.post('/api/auth/login', body)
  }
  if (!res.ok()) {
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Onboarding GmbH', uid: 'ATU87654341', kassenId: 'E2E-KOPF-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await request.post('/api/auth/login', body)
  }
  return (await res.json()) as Login
}

async function anmelden(page: Page, l: Login) {
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    if (sessionStorage.getItem('e2e:angemeldet')) return
    sessionStorage.setItem('e2e:angemeldet', '1')
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token: l.token, authJson: JSON.stringify({ user: l.user, mandant: l.mandant, kassen: l.kassen }),
    mandantId: l.mandant.id, kasseId: l.kassen[0]!.id,
  })
}

test('Handy: schmale Kopfleiste, ☰ klappt das Menü auf, ein Tipp führt hin und schließt es', async ({ page, request }) => {
  await expect.poll(async () => (await request.get('/api/health')).status(), { timeout: 35_000 }).toBe(200)
  await anmelden(page, await adminLogin(request))
  await page.goto('/dashboard')

  const kopf = page.getByTestId('kopf-schmal')
  await expect(kopf).toBeVisible()
  // Nichts ragt über den Bildschirmrand: die Seite scrollt nicht seitlich
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const hoehe = (await kopf.boundingBox())!.height
  expect(hoehe).toBeLessThan(70)
  await page.screenshot({ path: test.info().outputPath('kopf-zu.png') })

  await page.getByTestId('mobil-menue-knopf').click()
  const menue = page.getByTestId('mobil-menue')
  await expect(menue).toBeVisible()
  await expect(menue.getByRole('button', { name: 'Abmelden' })).toBeVisible()
  await expect(menue.getByTestId('kopf-benutzer')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: test.info().outputPath('kopf-offen.png') })

  await menue.getByRole('link', { name: 'Kasse', exact: true }).click()
  await expect(page).toHaveURL(/\/kasse$/)
  await expect(menue).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('kasse-handy.png') })
})

test('breiter Bildschirm: weiterhin die volle Menüleiste', async ({ browser, request }) => {
  const ctx  = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  try {
    await anmelden(page, await adminLogin(request))
    await page.goto('/dashboard')
    await expect(page.getByRole('button', { name: 'Abmelden' })).toBeVisible()
    await expect(page.getByTestId('kopf-schmal')).toHaveCount(0)
    await expect(page.getByTestId('mobil-menue-knopf')).toHaveCount(0)
  } finally {
    await ctx.close()
  }
})
