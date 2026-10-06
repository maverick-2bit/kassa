import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Einstellungen → System → Leitstand (Karte, nur Admin):
 *  1. Ohne Konfiguration (der Normalfall jeder Bestandskasse) steht dort „Nicht eingerichtet" samt
 *     kurzer Anleitung — kein Fehler, kein Testknopf, kein Hostname.
 *  2. Mit Konfiguration (Antwort des Backends simuliert — eingerichtet wird sonst per Installer in der
 *     .env der Box): „Aktiv" mit Hostname, letzter Meldung relativ und Erfolgszeile; „Testmeldung
 *     senden" zeigt das Ergebnis samt Hinweisen des Servers; ein Fehlschlag steht rot da.
 *  3. Die Routen sind nicht öffentlich (401 ohne Anmeldung), die Testmeldung sagt ohne Konfiguration
 *     409 (es geht kein Netzverkehr hinaus), und es gibt keinen Schreibweg.
 *
 * Das Backend läuft im E2E ohne LEITSTAND_URL/LEITSTAND_TOKEN → der Dienst ist aus.
 *
 * Der Dateiname sortiert hinter onboarding.spec.ts (system-…): das Onboarding richtet die Instanz
 * über das Setup-Formular ein und braucht dafür eine FRISCHE Datenbank — dieses Spec darf sie
 * im Gesamtlauf nicht vorher per API einrichten. Der /api/setup-Rückfall in adminLogin gilt nur
 * für den Solo-Lauf dieser Datei.
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

test.use({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
test.setTimeout(150_000)

type Login = { token: string; user: unknown; mandant: { id: string }; kassen: { id: string }[] }

/**
 * /api/auth/login ist je IP auf 10/min begrenzt (429), und die Suite teilt sich 127.0.0.1:
 * bei 429 abwarten und erneut versuchen, statt fälschlich in /api/setup zu fallen.
 */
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

let gemerkterLogin: Login | null = null
async function adminLogin(request: APIRequestContext): Promise<Login> {
  if (gemerkterLogin) return gemerkterLogin
  let res = await loginAbwarten(request)
  if (!res.ok()) {
    // Solo-Lauf gegen frische DB: Instanz per API einrichten (FO_STUB=true)
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Leitstand GmbH', uid: 'ATU87654333', kassenId: 'E2E-LS-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await loginAbwarten(request)
    if (!res.ok()) throw new Error(`Login nach Setup fehlgeschlagen (${res.status()})`)
  }
  gemerkterLogin = (await res.json()) as Login
  return gemerkterLogin
}

/** Anmeldung in den Browser legen (Muster der übrigen Specs) */
async function anmelden(page: Page, request: APIRequestContext) {
  const login = await adminLogin(request)
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token: login.token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId: login.mandant.id, kasseId: login.kassen[0]!.id,
  })
  return login
}

test.describe('Einstellungen → System → Leitstand', () => {

test('ohne Konfiguration: „Nicht eingerichtet" mit Anleitung — kein Fehler, kein Testknopf', async ({ page, request }) => {
  await expect.poll(
    async () => (await request.get('/api/health')).status(),
    { timeout: 35_000, intervals: [500, 1000, 2000, 3000] },
  ).toBe(200)
  await anmelden(page, request)

  await page.goto('/einstellungen?bereich=system')
  const karte = page.getByTestId('leitstand-karte')
  await expect(karte.getByRole('heading', { name: 'Leitstand' })).toBeVisible()
  await expect(karte.getByTestId('leitstand-zustand')).toHaveText('Nicht eingerichtet')
  await expect(karte).toContainText('nicht eingerichtet')
  await expect(karte).toContainText('leitstand.json')
  await expect(karte).toContainText('ops/DEPLOYMENT.md')
  await expect(karte.getByTestId('leitstand-host')).toHaveCount(0)
  await expect(karte.getByRole('button', { name: /testmeldung/i })).toHaveCount(0)
  // das Backend hat sauber geantwortet (kein 500, kein Fehlerkasten)
  await expect(karte).not.toContainText('konnte nicht geladen werden')
  await expect(karte.getByTestId('leitstand-konfig-fehler')).toHaveCount(0)
})

test('mit Konfiguration: Hostname, letzte Meldung, Testmeldung mit Ergebnis und Hinweisen', async ({ page, request }) => {
  await anmelden(page, request)
  const jetzt = Date.now()
  await page.route('**/api/system/leitstand', route => route.fulfill({
    json: {
      aktiv: true, urlHost: 'leitstand.example.at', intervallSekunden: 60,
      letzteErfolgreicheMeldungAm: new Date(jetzt - 2 * 60_000).toISOString(),
      letzterFehler: null, naechsterVersuchAm: new Date(jetzt + 45_000).toISOString(),
    },
  }))
  let gesendet = 0
  await page.route('**/api/system/leitstand/test', route => {
    gesendet++
    return route.fulfill({ json: { ok: true, status: 200, dauerMs: 123, hinweise: ['Box ist dem Leitstand bekannt'], fehler: null } })
  })

  await page.goto('/einstellungen?bereich=system')
  const karte = page.getByTestId('leitstand-karte')
  await expect(karte.getByTestId('leitstand-zustand')).toHaveText('Aktiv')
  await expect(karte.getByTestId('leitstand-host')).toHaveText('leitstand.example.at')
  await expect(karte.getByTestId('leitstand-letzte')).toContainText('vor 2 Minuten')
  await expect(karte.getByTestId('leitstand-ok')).toBeVisible()
  await expect(karte.getByTestId('leitstand-fehler')).toHaveCount(0)
  // nie ein Token oder die vollständige Adresse
  await expect(karte).not.toContainText(/Bearer|tok_|api\/v1/)

  await karte.getByRole('button', { name: 'Testmeldung senden' }).click()
  const ergebnis = karte.getByTestId('leitstand-test-ergebnis')
  await expect(ergebnis).toContainText('Testmeldung angenommen')
  await expect(ergebnis).toContainText('HTTP 200')
  await expect(ergebnis).toContainText('Box ist dem Leitstand bekannt')
  expect(gesendet).toBe(1)
})

test('Testmeldung scheitert: das Ergebnis steht rot da, samt Status und Grund', async ({ page, request }) => {
  await anmelden(page, request)
  await page.route('**/api/system/leitstand', route => route.fulfill({
    json: {
      aktiv: true, urlHost: 'leitstand.example.at', intervallSekunden: 60,
      letzteErfolgreicheMeldungAm: null,
      letzterFehler: 'Anmeldung abgelehnt (401) — Token falsch oder Box im Leitstand deaktiviert',
      naechsterVersuchAm: new Date(Date.now() + 120_000).toISOString(),
    },
  }))
  await page.route('**/api/system/leitstand/test', route => route.fulfill({
    json: { ok: false, status: 401, dauerMs: 98, hinweise: [], fehler: 'Anmeldung abgelehnt (401) — Token falsch oder Box im Leitstand deaktiviert' },
  }))

  await page.goto('/einstellungen?bereich=system')
  const karte = page.getByTestId('leitstand-karte')
  await expect(karte.getByTestId('leitstand-fehler')).toContainText('Anmeldung abgelehnt (401)')
  await expect(karte.getByTestId('leitstand-ok')).toHaveCount(0)

  await karte.getByRole('button', { name: 'Testmeldung senden' }).click()
  await expect(karte.getByTestId('leitstand-test-ergebnis')).toContainText('Testmeldung fehlgeschlagen')
  await expect(karte.getByTestId('leitstand-test-ergebnis')).toContainText('HTTP 401')
})

test('die Routen sind nicht öffentlich, die Testmeldung sendet ohne Konfiguration nichts, es gibt keinen Schreibweg', async ({ request }) => {
  expect((await request.get('/api/system/leitstand')).status()).toBe(401)
  expect((await request.post('/api/system/leitstand/test')).status()).toBe(401)

  const login = await adminLogin(request)
  const kopf = { Authorization: `Bearer ${login.token}` }
  const status = await request.get('/api/system/leitstand', { headers: kopf })
  expect(status.status()).toBe(200)
  expect(await status.json()).toEqual({
    aktiv: false, urlHost: null, intervallSekunden: null,
    letzteErfolgreicheMeldungAm: null, letzterFehler: null, naechsterVersuchAm: null,
  })
  expect((await request.post('/api/system/leitstand/test', { headers: kopf })).status()).toBe(409)
  for (const methode of ['put', 'patch', 'delete'] as const) {
    for (const pfad of ['/api/system/leitstand', '/api/system/leitstand/test']) {
      const res = await request[methode](pfad, { headers: kopf })
      expect(res.status(), `${methode} ${pfad}`).toBe(404)
    }
  }
})

})
