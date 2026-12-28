import { test, expect, type APIRequestContext } from '@playwright/test'

/**
 * Zielrechnungen durch die Oberfläche: Kunde mit eigenem Zahlungsziel und Rechnungshinweis anlegen → Rechnung →
 * offener Posten, Umsatzbericht und BMD-Export zeigen sie. Läuft auch solo (richtet die Instanz selbst ein).
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

test.use({ serviceWorkers: 'block' })
test.setTimeout(150_000)

interface Login { token: string; user: unknown; mandant: { id: string } & Record<string, unknown>; kassen: { id: string }[] }

/** /api/auth/login ist auf 10 Anmeldungen je Minute begrenzt (429): abwarten statt fälschlich in /api/setup zu fallen. */
async function loginAbwarten(request: APIRequestContext) {
  const body = { data: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT } }
  for (let versuch = 0; versuch < 6; versuch++) {
    const res = await request.post('/api/auth/login', body)
    if (res.status() !== 429) return res
    const sekunden = Math.min(Math.max(Number(res.headers()['retry-after']) || 10, 2), 65)
    await new Promise(r => setTimeout(r, sekunden * 1000))
  }
  return request.post('/api/auth/login', body)
}

async function adminLogin(request: APIRequestContext): Promise<Login> {
  let res = await loginAbwarten(request)
  if (!res.ok()) {
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Zielrechnung GmbH', uid: 'ATU87654331', kassenId: 'E2E-ZIEL-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await loginAbwarten(request)
  }
  return (await res.json()) as Login
}

test('Zielrechnung: Kunde mit Zahlungsziel, offener Posten, Umsatzbericht und BMD-Export', async ({ page, request }) => {
  const login   = await adminLogin(request)
  const headers = { Authorization: `Bearer ${login.token}` }
  const kasseId = login.kassen[0]!.id
  const module  = await (await request.get('/api/mandanten/module', { headers })).json()
  expect((await request.patch('/api/mandanten/module', { headers, data: { ...module, modulAngeboteAktiv: true } })).ok()).toBe(true)

  await page.addInitScript((d: Record<string, string>) => {
    for (const [k, v] of Object.entries(d)) localStorage.setItem(`kassa:${k}`, v)
  }, {
    token: login.token,
    auth: JSON.stringify({ user: login.user, mandant: { ...login.mandant, modulAngeboteAktiv: true }, kassen: login.kassen }),
    mandantId: login.mandant.id, kasseId,
  })

  const firma = `Zielkunde ${Date.now()}`
  await page.goto('/kunden')
  await page.getByRole('button', { name: '+ Neuer Kunde' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Firma').fill(firma)
  await dialog.getByTestId('kunde-zahlungsziel').fill('999')
  await dialog.getByRole('button', { name: 'Anlegen' }).click()
  await expect(dialog.getByText(/Zahlungsziel: bitte 0 bis 365/)).toBeVisible()
  await dialog.getByTestId('kunde-zahlungsziel').fill('30')
  await dialog.getByTestId('kunde-rechnungshinweis').fill('Steuerschuldnerschaft des Leistungsempfängers')
  await dialog.getByRole('button', { name: 'Anlegen' }).click()
  await expect(dialog).toHaveCount(0)

  const kunden = await (await request.get(`/api/kunden?suche=${encodeURIComponent(firma)}`, { headers })).json() as Array<{ id: string; firma?: string; zahlungszielTage?: number }>
  const kunde  = kunden.find(k => k.firma === firma)!
  expect(kunde.zahlungszielTage).toBe(30)

  const erstelle = async (url: string, data: object) => {
    const res = await request.post(url, { headers, data })
    expect(res.status(), await res.text()).toBe(201)
    return res.json()
  }
  const angebot = await erstelle('/api/angebote', {
    kasseId, kundeId: kunde.id, positionen: [{ bezeichnung: 'Service', menge: 1, einzelpreisBreutto: 12000, mwstSatz: 'normal' }],
  })
  const ls = await erstelle('/api/lieferscheine', { angebotId: angebot.id })
  const sr = await erstelle('/api/sammelrechnungen', { lieferscheinIds: [ls.id] })
  const nummer = `SR-${String(sr.nummer).padStart(4, '0')}`

  await page.goto('/offene-posten')
  await expect(page.locator('tr', { hasText: firma })).toContainText(nummer)

  // Übersicht (erste Ansicht) und Umsatz zeigen die Rechnung getrennt vom Kassenumsatz
  await page.goto('/berichte')
  for (const ansicht of ['Übersicht', 'Umsatz']) {
    await page.getByRole('button', { name: ansicht, exact: true }).click()
    await page.getByRole('button', { name: 'Bericht laden' }).click()
    const block = page.getByTestId('bericht-rechnungen')
    await expect(block.locator('tr', { hasText: nummer })).toContainText(firma)
  }
  await page.screenshot({ path: 'test-results/zielrechnungen-bericht.png', fullPage: true })

  await page.goto('/bmd-export')
  await expect(page.getByTestId('bmd-rechnungen')).toBeChecked()
  const [antwort] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/api/export/bmd')),
    page.getByRole('main').getByRole('button', { name: /export|herunterladen/i }).last().click(),
  ])
  expect(antwort.url()).toContain('rechnungen=true')
  expect(antwort.status()).toBe(200)
  await page.screenshot({ path: 'test-results/zielrechnungen-bmd.png', fullPage: true })
})
