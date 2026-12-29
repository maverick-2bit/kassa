import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Handy-Breite: Keine Seite der Kassa darf seitlich scrollen — auf keinem Handy. Geprüft wird das schmalste gängige
 * Android (360 CSS-Pixel) und ein großes (Samsung XCover 7: 412). Tabellen und breite Raster scrollen in ihrem eigenen
 * Kasten (overflow-x), nie die ganze Seite.
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'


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


const BREITEN = [360, 412]
test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' })
test.setTimeout(600_000)

export const SEITEN = [
  '/dashboard', '/tische', '/kasse', '/artikel', '/wareneingang', '/eingangsrechnungen', '/lagerbuchungen', '/lagerstand', '/inventur', '/modifikatoren', '/preisregeln',
  '/pos-konfiguration', '/belege', '/einstellungen', '/module', '/benutzer', '/tagesabschluss', '/kassenbuch', '/berichte',
  '/kunden', '/angebote', '/auftraege', '/beleg-archiv', '/wartungsvertraege', '/offene-posten', '/gutscheine', '/sb-bestellungen',
  '/lieferungen', '/reservierungen', '/tickets', '/zeiterfassung', '/lieferanten', '/preislisten', '/einkaufsbestellungen',
  '/uebernahme', '/bestellliste', '/dep-export', '/bmd-export', '/werbefolien', '/dienstplan', '/finanzpruefung',
]

/** Elemente, an denen die Seite zu breit wird: ragen rechts hinaus, ihr Elternteil aber nicht (erste Stelle) */
async function ueberbreite(page: Page, BREITE: number) {
  return page.evaluate((vw) => {
    const raus = (el: Element) => el.getBoundingClientRect().right > vw + 1
    const eingesperrt = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX
        if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true
      }
      return false
    }
    const funde: string[] = []
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0 || !raus(el) || eingesperrt(el)) continue
      if (el.parentElement && el.parentElement !== document.body && raus(el.parentElement)) continue
      const cls = (el.getAttribute('class') ?? '').slice(0, 90)
      const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
      funde.push(`${el.tagName.toLowerCase()} [${Math.round(r.left)}–${Math.round(r.right)}] .${cls} „${txt}"`)
    }
    return { breite: document.documentElement.scrollWidth, funde: funde.slice(0, 8) }
  }, BREITE)
}

test('Handy-Breite: keine Seite scrollt seitlich', async ({ page, request }) => {
  await expect.poll(async () => (await request.get('/api/health')).status(), { timeout: 35_000 }).toBe(200)
  await anmelden(page, await adminLogin(request))
  const fehler: string[] = []
  const pruefe = async (breite: number, wo: string) => {
    const u = await ueberbreite(page, breite)
    if (u.breite > breite) fehler.push(`${breite} px ${wo}: ${u.breite}px\n    ${u.funde.join('\n    ')}`)
  }
  for (const breite of BREITEN) {
    await page.setViewportSize({ width: breite, height: 800 })
    for (const pfad of SEITEN) {
      // Kein „networkidle": die Kassa hält SSE-Verbindungen offen
      await page.goto(pfad, { waitUntil: 'load' })
      await page.waitForTimeout(1500)
      await pruefe(breite, pfad)
    }
    // Offener Tisch (Bonieren am Tisch)
    await page.goto('/tische', { waitUntil: 'load' })
    const tisch = page.locator('main button.group').first()
    await expect(tisch).toBeVisible()
    {
      await tisch.click()
      await page.waitForURL(/\/tische\/.+/)
      await page.waitForTimeout(1500)
      await pruefe(breite, 'offener Tisch')
      // Fußleiste: „← Tische" und „Parken" fest am unteren Bildschirmrand, auch ohne Scrollen
      const leiste = page.getByTestId('tisch-fussleiste')
      await expect(leiste).toBeVisible()
      const box = await leiste.boundingBox()
      expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(800)
      await expect(leiste.getByRole('button', { name: '← Tische' })).toBeVisible()
      await expect(leiste.getByRole('button', { name: /^Parken/ })).toBeDisabled()
      await page.screenshot({ path: `test-results/tisch-fussleiste-${breite}.png` })
    }
    // Breite Listen (Artikel): Spalten rechts (z. B. „Bearbeiten") dürfen nicht abgeschnitten sein —
    // die Tabelle scrollt seitlich in ihrem Rahmen (wischen), die Seite selbst nicht
    await page.goto('/artikel', { waitUntil: 'load' })
    const bearbeiten = page.getByRole('button', { name: 'Bearbeiten' }).first()
    await expect(bearbeiten).toBeAttached()
    const abgeschnitten = await bearbeiten.evaluate(knopf => {
      const r = knopf.getBoundingClientRect()
      for (let el = knopf.parentElement; el; el = el.parentElement) {
        const ox = getComputedStyle(el).overflowX
        if (ox !== 'hidden' && ox !== 'clip') continue
        const a = el.getBoundingClientRect()
        if (r.right > a.right + 1 || r.left < a.left - 1) return `${el.tagName}.${el.className}`
      }
      return null
    })
    if (abgeschnitten) fehler.push(`${breite} px /artikel: „Bearbeiten" abgeschnitten von ${abgeschnitten}`)
    await bearbeiten.scrollIntoViewIfNeeded()
    await expect(bearbeiten).toBeInViewport()
    await page.screenshot({ path: `test-results/artikel-wischen-${breite}.png` })
  }
  console.log(fehler.length === 0 ? 'Alle Seiten passen.' : `Zu breit:\n${fehler.join('\n')}`)
  expect(fehler).toEqual([])
})
