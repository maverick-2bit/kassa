import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Passwörter ohne Administrator-Gedächtnis:
 *  1. Admin legt einen Benutzer ohne Passwort an → die Kassa zeigt ein vorläufiges Passwort einmal an
 *  2. Wer sich damit anmeldet, sieht statt der Kassa nur „Eigenes Passwort festlegen"; danach geht es normal weiter
 *  3. „Passwort zurücksetzen" in der Benutzerverwaltung → neues vorläufiges Passwort
 *  4. Anmeldeseite: „Passwort vergessen?" — Antwort ohne Hinweis darauf, ob es die Adresse gibt
 *  5. /passwort-neu ohne Schlüssel erklärt, was zu tun ist
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

test.use({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
test.setTimeout(150_000)

interface Login {
  token: string
  user: { id: string; passwortAendern: boolean } & Record<string, unknown>
  mandant: { id: string } & Record<string, unknown>
  kassen: { id: string }[]
}

/** /api/auth/login ist je IP auf 10/min begrenzt (429) — abwarten statt scheitern */
async function loginAbwarten(request: APIRequestContext, email: string, passwort: string) {
  const body = { data: { email, passwort } }
  for (let versuch = 0; versuch < 6; versuch++) {
    const res = await request.post('/api/auth/login', body)
    if (res.status() !== 429) return res
    const sekunden = Math.min(Math.max(Number(res.headers()['retry-after']) || 10, 2), 65)
    await new Promise(r => setTimeout(r, sekunden * 1000))
  }
  return request.post('/api/auth/login', body)
}

async function adminLogin(request: APIRequestContext): Promise<Login> {
  let res = await loginAbwarten(request, ADMIN_EMAIL, ADMIN_PASSWORT)
  if (!res.ok()) {
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Onboarding GmbH', uid: 'ATU87654339', kassenId: 'E2E-PW-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await loginAbwarten(request, ADMIN_EMAIL, ADMIN_PASSWORT)
  }
  if (!res.ok()) throw new Error(`Admin-Login fehlgeschlagen (${res.status()}): ${await res.text()}`)
  return (await res.json()) as Login
}

/** Anmeldung in den Browser legen — einmal je Tab (sonst stellte jedes Neuladen die alte wieder her) */
async function anmelden(page: Page, l: Login) {
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    if (sessionStorage.getItem('e2e:angemeldet')) return
    sessionStorage.setItem('e2e:angemeldet', '1')
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    if (d.kasseId) localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token: l.token, authJson: JSON.stringify({ user: l.user, mandant: l.mandant, kassen: l.kassen }),
    // Der neue Kellner hat (noch) keine Kasse zugeordnet
    mandantId: l.mandant.id, kasseId: l.kassen[0]?.id ?? '',
  })
}

test.describe.serial('Passwort: Erstpasswort, Zurücksetzen, vergessen', () => {
  const nr    = String(Math.floor(Math.random() * 1e8)).padStart(8, '0')
  const email = `e2e-pw-${nr}@test.at`
  const name  = `PW Person ${nr}`
  let erstPasswort = ''
  let userId = ''

  test.afterAll(async ({ request }) => {
    if (!userId) return
    const admin = await adminLogin(request)
    await request.delete(`/api/users/${userId}`, { headers: { Authorization: `Bearer ${admin.token}` } })
  })

  test('Admin legt einen Benutzer ohne Passwort an: vorläufiges Passwort wird einmal angezeigt', async ({ page, request }) => {
    await expect.poll(async () => (await request.get('/api/health')).status(), { timeout: 35_000 }).toBe(200)
    await anmelden(page, await adminLogin(request))
    await page.goto('/benutzer')
    await page.getByRole('button', { name: '+ Neuer Benutzer' }).click()
    const dialog = page.getByRole('dialog')
    // „Nur PIN-Zugang" ist für neue Kellner vorausgewählt — für ein Konto mit E-Mail abwählen
    await dialog.getByLabel(/Nur PIN-Zugang/).uncheck()
    await dialog.getByLabel('Name *').fill(name)
    await dialog.getByLabel(/^E-Mail/).fill(email)
    await expect(dialog.getByTestId('zugang-per-mail')).toBeVisible()
    await dialog.getByRole('button', { name: 'Anlegen' }).click()

    const anzeige = page.getByTestId('zugang-anzeige')
    await expect(anzeige).toBeVisible()
    erstPasswort = (await anzeige.getByTestId('erst-passwort').textContent())!.trim()
    expect(erstPasswort).toMatch(/^\w{4}-\w{4}-\w{4}$/)
    await anzeige.getByRole('button', { name: 'Fertig' }).click()

    const zeile = page.getByRole('row').filter({ hasText: name })
    await expect(zeile.getByTestId('passwort-vorlaeufig')).toBeVisible()
  })

  test('Anmeldung mit dem vorläufigen Passwort: erst ein eigenes festlegen, dann geht es weiter', async ({ page, request }) => {
    const res = await loginAbwarten(request, email, erstPasswort)
    expect(res.ok(), await res.text()).toBe(true)
    const l = (await res.json()) as Login
    userId = l.user.id
    expect(l.user.passwortAendern).toBe(true)
    await anmelden(page, l)

    await page.goto('/kasse')
    await expect(page.getByRole('heading', { name: 'Eigenes Passwort festlegen' })).toBeVisible()
    const form = page.getByTestId('passwort-aendern')
    await expect(form.locator('#altes-passwort')).toHaveCount(0)
    await form.locator('#neues-passwort').fill('kurz')
    await form.locator('#neues-passwort-2').fill('kurz')
    await form.getByRole('button', { name: 'Passwort speichern' }).click()
    await expect(form.getByRole('alert')).toHaveText('Mindestens 8 Zeichen')

    await form.locator('#neues-passwort').fill('e2e-eigenes-pw-1')
    await form.locator('#neues-passwort-2').fill('e2e-eigenes-pw-1')
    await form.getByRole('button', { name: 'Passwort speichern' }).click()
    await expect(page.getByRole('heading', { name: 'Eigenes Passwort festlegen' })).toHaveCount(0)
    // Beim Anlegen war keine Berechtigung angehakt: Das sagt die Kassa jetzt, statt zurück zur Anmeldung zu springen
    await expect(page.getByTestId('keine-berechtigung')).toBeVisible()
    await expect(page.getByTestId('kopf-benutzer')).toHaveText(name)
    await expect(page).toHaveURL(/\/keine-berechtigung$/)

    expect((await loginAbwarten(request, email, 'e2e-eigenes-pw-1')).ok()).toBe(true)
  })

  test('Admin setzt das Passwort zurück: neues vorläufiges Passwort', async ({ page, request }) => {
    await anmelden(page, await adminLogin(request))
    await page.goto('/benutzer')
    const zeile = page.getByRole('row').filter({ hasText: name })
    await expect(zeile.getByTestId('passwort-vorlaeufig')).toHaveCount(0)
    await zeile.getByRole('button', { name: 'Passwort zurücksetzen' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(/Per Mail an/).uncheck()
    await dialog.getByTestId('passwort-zuruecksetzen-ok').click()
    const neu = (await page.getByTestId('erst-passwort').textContent())!.trim()
    expect(neu).not.toBe(erstPasswort)
    await page.getByRole('button', { name: 'Fertig' }).click()
    await expect(zeile.getByTestId('passwort-vorlaeufig')).toBeVisible()

    const res = await loginAbwarten(request, email, neu)
    expect(res.ok()).toBe(true)
    expect(((await res.json()) as Login).user.passwortAendern).toBe(true)
  })

  test('Anmeldeseite: „Passwort vergessen?" antwortet, ohne zu verraten, ob es die Adresse gibt', async ({ page }) => {
    await page.goto('/login')
    await page.getByTestId('passwort-vergessen').click()
    await page.getByLabel('E-Mail').fill('gibt-es-nicht@test.at')
    await page.getByRole('button', { name: 'Link schicken' }).click()
    await expect(page.getByTestId('passwort-vergessen-antwort')).toBeVisible()
    await page.getByRole('button', { name: 'Zurück zur Anmeldung' }).click()
    await expect(page.getByTestId('passwort-vergessen')).toBeVisible()
  })

  test('/passwort-neu ohne Schlüssel erklärt, was zu tun ist', async ({ page }) => {
    await page.goto('/passwort-neu')
    await expect(page.getByText('Der Link ist unvollständig')).toBeVisible()
  })
})
