import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Artikel-Tasten sind alle gleich groß: Ein langer Name (drei Zeilen) macht nicht nur seine eigene Taste höher, sondern
 * alle Tasten im Raster richten sich nach der größten. Geprüft am Handy (360 px) und am Tablet.
 * Legt eine Warengruppe mit Artikeln an — am Ende aufgeräumt.
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

test.use({ serviceWorkers: 'block' })
test.setTimeout(120_000)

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
        firmenname: 'E2E Onboarding GmbH', uid: 'ATU87654331', kassenId: 'E2E-KACHEL-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await loginAbwarten(request)
  }
  return (await res.json()) as Login
}

async function anmelden(page: Page, login: Login, kasseId: string) {
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    if (sessionStorage.getItem('e2e:angemeldet')) return
    sessionStorage.setItem('e2e:angemeldet', '1')
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token: login.token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId: login.mandant.id, kasseId,
  })
}

/** Ein Wisch als Touch-Ereignisse: Start an `von`, Ende an `bis`, beides auf dem Element `selektor`. */
test('Artikel-Tasten sind alle gleich hoch — die größte gibt das Maß vor', async ({ page, request }) => {
  const login = await adminLogin(request)
  const auth  = { Authorization: `Bearer ${login.token}` }
  const p     = `Kh${Date.now() % 1_000_000}`

  const post = async <T = { id: string }>(url: string, data: unknown): Promise<T> => {
    const res = await request.post(url, { headers: auth, data, timeout: 90_000 })
    expect(res.ok(), `${url}: ${await res.text()}`).toBe(true)
    return (await res.json()) as T
  }

  const gruppe = await post('/api/kategorien', { name: `${p} Speisen`, farbe: 'rot', reihenfolge: 7401 })
  const namen  = ['Cola', 'Bier', `Gebackenes Schweinsschnitzel mit Petersilerdäpfeln und Preiselbeeren`, 'Tee', 'Wein', 'Suppe']
  const artikel = []
  for (const [i, n] of namen.entries()) {
    artikel.push(await post('/api/artikel', { bezeichnung: `${p} ${n}`, preisBruttoCent: 300 + i * 10, mwstSatz: 'normal', kategorieId: gruppe.id }))
  }
  const kasse = await post<{ kasseId: string }>('/api/kassen', { kassenId: `E2E-KH-${p}`, bezeichnung: `${p} Kachelkasse`, umgebung: 'test' })
  const cfg = await request.put(`/api/kassen/${kasse.kasseId}/pos-config`, {
    headers: auth, data: { sichtbareKategorieIds: [gruppe.id], startFavoriten: false, startKategorieId: null },
  })
  expect(cfg.ok(), await cfg.text()).toBe(true)

  try {
    await anmelden(page, login, kasse.kasseId)
    for (const breite of [360, 820]) {
      await page.setViewportSize({ width: breite, height: 800 })
      await page.goto('/kasse')
      const kacheln = page.getByTestId('artikel-kachel').filter({ hasText: p })
      await expect(kacheln).toHaveCount(namen.length)
      const hoehen = await kacheln.evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().height)))
      expect(new Set(hoehen).size, `Höhen bei ${breite} px: ${hoehen.join(', ')}`).toBe(1)
      // Preis steht bei allen unten — auch bei den kurzen Namen
      const abstand = await kacheln.evaluateAll(els => els.map(e => {
        const preis = [...e.querySelectorAll('p')].find(x => x.textContent?.includes('€'))
        return preis ? Math.round(e.getBoundingClientRect().bottom - preis.getBoundingClientRect().bottom) : -1
      }))
      expect(Math.max(...abstand) - Math.min(...abstand), `Preis-Abstand unten bei ${breite} px: ${abstand.join(', ')}`).toBeLessThanOrEqual(2)
      await page.screenshot({ path: `test-results/kacheln-gleich-hoch-${breite}.png` })
    }
  } finally {
    await request.post(`/api/kassen/${kasse.kasseId}/ausser-betrieb`, { headers: auth, data: {} })
    for (const a of artikel) await request.delete(`/api/artikel/${a.id}`, { headers: auth })
    await request.delete(`/api/kategorien/${gruppe.id}`, { headers: auth })
  }
})
