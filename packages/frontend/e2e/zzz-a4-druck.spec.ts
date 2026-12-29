import { test, expect, type APIRequestContext } from '@playwright/test'

/**
 * A4-Ausgabe eines Belegs unter den Sicherheitsregeln der Produktion (CSP aus nginx.conf): der QR-Code ist da und der
 * Druck startet von selbst. Läuft auch solo (richtet die Instanz selbst ein).
 */

const ADMIN = { email: 'e2e-onboarding@test.at', passwort: 'e2e-passwort-12345' }

test.use({ serviceWorkers: 'block' })

async function anmelden(request: APIRequestContext) {
  let res = await request.post('/api/auth/login', { data: ADMIN })
  if (!res.ok()) {
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Druck GmbH', uid: 'ATU87654332', kassenId: 'E2E-DRUCK-001', umgebung: 'test',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        admin: { name: 'E2E Admin', ...ADMIN },
      },
    })
    expect(setup.ok(), await setup.text()).toBe(true)
    res = await request.post('/api/auth/login', { data: ADMIN })
  }
  return res.json()
}

test('A4-Beleg: QR-Code vorhanden, Druck startet genau einmal', async ({ page, request }) => {
  const login = await anmelden(request)
  await page.addInitScript((d: Record<string, string>) => {
    for (const [k, v] of Object.entries(d)) localStorage.setItem(`kassa:${k}`, v)
  }, {
    token: login.token, auth: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId: login.mandant.id, kasseId: login.kassen[0].id,
  })
  await page.context().addInitScript(() => {
    const w = window as unknown as { gedruckt: number }
    w.gedruckt = 0
    window.print = () => { w.gedruckt++ }
  })

  const antwort = await page.goto('/belege')
  expect(antwort?.headers()['content-security-policy']).toContain("script-src 'self'")

  await page.getByRole('button', { name: 'Ausgeben' }).first().click()
  const [fenster] = await Promise.all([page.waitForEvent('popup'), page.getByText('A4 / PDF').click()])
  await expect(fenster.getByRole('img', { name: 'RKSV-QR-Code' })).toBeVisible()
  await expect.poll(() => fenster.evaluate(() => (window as unknown as { gedruckt: number }).gedruckt)).toBe(1)
  await fenster.screenshot({ path: 'test-results/a4-beleg.png', fullPage: true })
})
