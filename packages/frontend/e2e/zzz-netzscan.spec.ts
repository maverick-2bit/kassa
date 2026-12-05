import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import type { NetzScanErgebnis } from '@kassa/shared'

/**
 * Netzscan in den Einstellungen (Einstellungen → Kassen & Drucker → Drucker → „Drucker im Netz suchen"):
 *  - unerlaubter Bereich (/16): verständlicher Fehler vom Backend, es wird nicht gescannt
 *  - eine einzelne, unbenutzte private Adresse: echter Scan, „Keine Geräte gefunden"
 *  - Ergebnis mit Drucker (Antwort nachgestellt, kein echtes Netz): Drucker gekennzeichnet, „Einrichten" öffnet das
 *    Drucker-Formular mit Adresse und Port vorbelegt; schon eingerichtete Adressen werden als solche gezeigt
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

test.use({ serviceWorkers: 'block' })
test.setTimeout(120_000)

type Login = { token: string; user: { id: string }; mandant: { id: string } & Record<string, unknown>; kassen: { id: string }[] }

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
        firmenname: 'E2E Onboarding GmbH', uid: 'ATU87654331', kassenId: 'E2E-EINR-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await loginAbwarten(request)
    if (!res.ok()) throw new Error(`Login nach Setup fehlgeschlagen (${res.status()})`)
  }
  return (await res.json()) as Login
}

async function anmelden(page: Page, login: Login) {
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token: login.token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId: login.mandant.id, kasseId: login.kassen[0]!.id,
  })
}

test('Netzscan: Grenzen, leeres Ergebnis, gefundenen Drucker einrichten', async ({ page, request }) => {
  const login = await adminLogin(request)
  const auth = { Authorization: `Bearer ${login.token}` }
  // Ein schon eingerichteter Drucker, damit die Liste „schon eingerichtet" zeigen kann
  const vorhandenIp = `10.254.${Math.floor(Math.random() * 200) + 20}.7`
  const vorhanden = await request.post('/api/bonierdrucker', { headers: auth, data: { name: `NS-Vorhanden-${Date.now() % 100000}`, ip: vorhandenIp, port: 9100 } })
  expect(vorhanden.ok(), await vorhanden.text()).toBe(true)
  const vorhandenId = ((await vorhanden.json()) as { id: string }).id

  try {
    await anmelden(page, login)
    await page.goto('/einstellungen?bereich=kassen')
    const sektion = page.locator('#einrichtung-drucker')
    await sektion.scrollIntoViewIfNeeded()
    await sektion.getByTestId('drucker-suchen').click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Drucker im Netz suchen' })
    await expect(dialog).toBeVisible()
    const feld = dialog.getByTestId('netzscan-bereiche')
    // Vorbelegt mit dem Netz eines bekannten Druckers
    await expect(feld).not.toHaveValue('')

    // 1. Zu groß: das Backend lehnt ab, bevor es irgendetwas verbindet
    await feld.fill('192.168.0.0/16')
    await dialog.getByTestId('netzscan-suchen').click()
    await expect(dialog.getByTestId('netzscan-fehler')).toContainText('zu groß')

    // 2. Echter Scan einer einzelnen, unbenutzten privaten Adresse
    await feld.fill('10.255.255.254')
    await dialog.getByTestId('netzscan-suchen').click()
    await expect(dialog.getByTestId('netzscan-ergebnis')).toContainText('Keine Geräte gefunden', { timeout: 30_000 })

    // 3. Ergebnis mit Druckern (nachgestellt): kennzeichnen, „schon eingerichtet", Einrichten mit Vorbelegung
    const ergebnis: NetzScanErgebnis = {
      bereiche: ['10.254.1.0/24'], adressen: 254, dauerMs: 4200,
      geraete: [
        { ip: '10.254.1.50', ports: [80, 9100], drucker: true, modell: 'EPSON TM-T88VI', name: 'Kueche' },
        { ip: vorhandenIp, ports: [9100], drucker: true, modell: null, name: null },
        { ip: '10.254.1.1', ports: [80, 443], drucker: false, modell: null, name: null },
      ],
    }
    await page.route('**/api/netzscan', route => route.request().method() === 'POST'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ergebnis) })
      : route.continue())
    await feld.fill('10.254.1.0/24')
    await dialog.getByTestId('netzscan-suchen').click()
    await expect(dialog.getByTestId('netzscan-ergebnis')).toContainText('3 Geräte gefunden, davon 2 Drucker')
    const zeilen = dialog.getByTestId('netzscan-geraet')
    await expect(zeilen).toHaveCount(3)
    await expect(zeilen.nth(0)).toContainText('EPSON TM-T88VI · Kueche')
    await expect(zeilen.nth(0)).toContainText('9100 (RAW)')
    await expect(zeilen.nth(1)).toContainText('schon eingerichtet')
    await expect(zeilen.nth(2).getByTestId('netzscan-uebernehmen')).toHaveCount(0)

    await zeilen.nth(0).getByTestId('netzscan-uebernehmen').click()
    const formular = page.getByRole('dialog').filter({ hasText: 'Neuen Drucker einrichten' })
    await expect(formular).toBeVisible()
    await expect(formular.getByLabel('IP-Adresse', { exact: true })).toHaveValue('10.254.1.50')
    await expect(formular.getByLabel('Port', { exact: true })).toHaveValue('9100')
    await expect(formular.getByLabel('Name', { exact: true })).toHaveValue('Kueche')
    await formular.getByRole('button', { name: 'Abbrechen' }).click()

    // Zurück im Suchdialog — das Ergebnis ist noch da
    await expect(dialog.getByTestId('netzscan-geraet')).toHaveCount(3)
    await dialog.getByTestId('netzscan-schliessen').click()
    await expect(dialog).toHaveCount(0)
  } finally {
    await request.delete(`/api/bonierdrucker/${vorhandenId}`, { headers: auth })
  }
})
